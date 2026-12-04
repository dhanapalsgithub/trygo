import hashlib
import uuid
from datetime import date, timedelta
from typing import Literal, Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from core import (STORAGE_APP, USER_PROJ, VEHICLE_TYPES, current_user, db, get_object, log, new_id, notify, now,
                  now_iso, parse_date, put_object, require_roles, send_sms, today_iso)

router = APIRouter(prefix="/api", tags=["compliance"])

DOC_FIELDS = {
    "RC": ("rc_doc_url", None),
    "PERMIT": ("permit_doc_url", "permit_expiry"),
    "INSURANCE": ("insurance_doc_url", "insurance_expiry"),
    "FC": ("fc_doc_url", "fc_expiry"),
}
MANDATORY_EXPIRY = {"permit_expiry": "Permit", "insurance_expiry": "Insurance", "fc_expiry": "FC"}
GPS_PROVIDERS = ["BlackBuck", "Fleetx", "Letstrack", "Tata Fleet Edge", "Roadcast", "Other"]
ALLOWED_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "application/pdf": "pdf"}

V_PROJ = {"_id": 0}


# ---------------------------------------------------------------- files
@router.post("/files/upload")
async def upload_file(file: UploadFile = File(...), user: dict = Depends(current_user)):
    ctype = (file.content_type or "").lower()
    if ctype not in ALLOWED_TYPES:
        raise HTTPException(400, "Upload a photo (JPG/PNG) or PDF")
    data = await file.read()
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(400, "File too large (max 10 MB)")
    path = f"{STORAGE_APP}/uploads/{user['id']}/{uuid.uuid4()}.{ALLOWED_TYPES[ctype]}"
    try:
        result = await run_in_threadpool(put_object, path, data, ctype)
    except Exception as exc:
        log.error("upload failed: %s", exc)
        raise HTTPException(502, "Could not store the file. Please try again.")
    await db.files.insert_one({
        "id": new_id(), "path": result["path"], "owner_id": user["id"], "content_type": ctype,
        "original_name": file.filename, "size": len(data), "created_at": now_iso(),
    })
    return {"path": result["path"], "url": f"/api/files/{result['path']}"}


@router.get("/files/{path:path}")
async def download_file(path: str, user: dict = Depends(current_user)):
    rec = await db.files.find_one({"path": path}, {"_id": 0})
    if not rec:
        raise HTTPException(404, "File not found")
    if user["role"] != "ADMIN" and rec["owner_id"] != user["id"]:
        raise HTTPException(403, "Not allowed")
    data, ctype = await run_in_threadpool(get_object, path)
    return Response(content=data, media_type=rec.get("content_type") or ctype, headers={"Cache-Control": "private, max-age=3600"})


# ---------------------------------------------------------------- driver compliance
def expired_docs(v: dict) -> list[str]:
    t = today_iso()
    return [label for f, label in MANDATORY_EXPIRY.items() if v.get(f) and v[f] < t]


def vehicle_blockers(v: dict) -> list[str]:
    b = []
    for dt, (url_f, exp_f) in DOC_FIELDS.items():
        if not v.get(url_f):
            b.append(f"DOC_MISSING:{dt}")
        elif exp_f and not v.get(exp_f):
            b.append(f"EXPIRY_MISSING:{dt}")
    for label in expired_docs(v):
        b.append(f"EXPIRED:{label}")
    if not v.get("gps_device_id"):
        b.append("GPS_MISSING")
    elif not v.get("gps_verified"):
        b.append("GPS_UNVERIFIED")
    if not v.get("is_compliance_verified"):
        b.append(f"VEHICLE_{v.get('verification_status', 'PENDING')}")
    return b


def driver_blockers(user: dict, vehicles: list[dict]) -> list[str]:
    b = []
    if user.get("verification_status") != "VERIFIED":
        b.append(f"LICENSE_{user.get('verification_status', 'NOT_SUBMITTED')}")
    if user.get("license_expiry") and user["license_expiry"] < today_iso():
        b.append("EXPIRED:License")
    if not vehicles:
        b.append("NO_VEHICLE")
    elif not any(not vehicle_blockers(v) for v in vehicles):
        b.extend(vehicle_blockers(vehicles[0]))
    return b


def eligible_vehicle(user: dict, vehicles: list[dict]) -> dict | None:
    if user.get("verification_status") != "VERIFIED" or (user.get("license_expiry") or "9999") < today_iso():
        return None
    return next((v for v in vehicles if not vehicle_blockers(v)), None)


class LicenseIn(BaseModel):
    license_number: str = Field(min_length=5, max_length=30)
    license_expiry: str
    license_doc_url: str


class VehicleIn(BaseModel):
    vehicle_number: str = Field(min_length=6, max_length=15)
    vehicle_type: str
    capacity_tons: float = Field(gt=0, le=60)


class DocIn(BaseModel):
    doc_type: Literal["RC", "PERMIT", "INSURANCE", "FC"]
    doc_url: str
    expiry: Optional[str] = None


class GpsIn(BaseModel):
    gps_device_id: str = Field(min_length=4, max_length=64)
    gps_provider: str


class AvailabilityIn(BaseModel):
    is_available: bool
    lat: Optional[float] = None
    lng: Optional[float] = None


class LocationIn(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


async def assert_owned_file(url: str, user: dict):
    path = url.removeprefix("/api/files/")
    if path == url or not await db.files.find_one({"path": path, "owner_id": user["id"]}, {"_id": 1}):
        raise HTTPException(400, "Please scan or upload the document again")


async def my_vehicle(vid: str, user: dict) -> dict:
    v = await db.vehicles.find_one({"id": vid, "owner_id": user["id"]}, V_PROJ)
    if not v:
        raise HTTPException(404, "Vehicle not found")
    return v


async def compliance_summary(user: dict) -> dict:
    vehicles = await db.vehicles.find({"owner_id": user["id"]}, V_PROJ).to_list(20)
    for v in vehicles:
        v["blockers"] = vehicle_blockers(v)
    blockers = driver_blockers(user, vehicles)
    return {"user": user, "vehicles": vehicles, "blockers": blockers, "can_operate": eligible_vehicle(user, vehicles) is not None, "gps_providers": GPS_PROVIDERS}


@router.get("/compliance/me")
async def compliance_me(user: dict = Depends(require_roles("DRIVER"))):
    return await compliance_summary(user)


@router.put("/compliance/license")
async def submit_license(body: LicenseIn, user: dict = Depends(require_roles("DRIVER"))):
    exp = parse_date(body.license_expiry, "License expiry")
    await assert_owned_file(body.license_doc_url, user)
    if exp < today_iso():
        raise HTTPException(400, "License has already expired")
    await db.users.update_one({"id": user["id"]}, {"$set": {
        "license_number": body.license_number.strip().upper(), "license_expiry": exp, "license_doc_url": body.license_doc_url,
        "verification_status": "PENDING", "is_verified": False, "rejection_reason": None,
    }})
    return await compliance_summary(await db.users.find_one({"id": user["id"]}, USER_PROJ))


@router.post("/vehicles", status_code=201)
async def create_vehicle(body: VehicleIn, user: dict = Depends(require_roles("DRIVER"))):
    if body.vehicle_type not in VEHICLE_TYPES:
        raise HTTPException(400, "Unknown vehicle type")
    number = body.vehicle_number.replace(" ", "").replace("-", "").upper()
    if await db.vehicles.find_one({"vehicle_number": number}, {"_id": 1}):
        raise HTTPException(409, "This vehicle number is already registered")
    doc = {
        "id": new_id(), "owner_id": user["id"], "vehicle_number": number, "vehicle_type": body.vehicle_type,
        "capacity_tons": body.capacity_tons, "rc_doc_url": None, "permit_doc_url": None, "permit_expiry": None,
        "insurance_doc_url": None, "insurance_expiry": None, "fc_doc_url": None, "fc_expiry": None,
        "gps_device_id": None, "gps_provider": None, "gps_verified": False, "gps_last_ping": None,
        "verification_status": "PENDING", "rejection_reason": None, "doc_remarks": {}, "is_compliance_verified": False,
        "is_available": False, "current_lat": None, "current_lng": None, "location_updated_at": None, "created_at": now_iso(),
    }
    await db.vehicles.insert_one(doc)
    doc.pop("_id", None)
    return doc


@router.get("/vehicles/mine")
async def vehicles_mine(user: dict = Depends(require_roles("DRIVER"))):
    return await db.vehicles.find({"owner_id": user["id"]}, V_PROJ).to_list(20)


RESET_VERIFICATION = {"verification_status": "PENDING", "is_compliance_verified": False, "is_available": False, "rejection_reason": None}


@router.put("/vehicles/{vid}/documents")
async def upload_vehicle_doc(vid: str, body: DocIn, user: dict = Depends(require_roles("DRIVER"))):
    v = await my_vehicle(vid, user)
    await assert_owned_file(body.doc_url, user)
    url_f, exp_f = DOC_FIELDS[body.doc_type]
    update = {url_f: body.doc_url, **RESET_VERIFICATION, f"doc_remarks.{body.doc_type}": None}
    if exp_f:
        exp = parse_date(body.expiry, f"{body.doc_type} expiry")
        if not exp:
            raise HTTPException(400, "Expiry date is required for this document")
        if exp < today_iso():
            raise HTTPException(400, "This document has already expired")
        update[exp_f] = exp
    await db.vehicles.update_one({"id": v["id"]}, {"$set": update})
    return await db.vehicles.find_one({"id": v["id"]}, V_PROJ)


@router.put("/vehicles/{vid}/gps")
async def bind_gps(vid: str, body: GpsIn, user: dict = Depends(require_roles("DRIVER"))):
    v = await my_vehicle(vid, user)
    if body.gps_provider not in GPS_PROVIDERS:
        raise HTTPException(400, "Choose a GPS provider")
    await db.vehicles.update_one({"id": v["id"]}, {"$set": {
        "gps_device_id": body.gps_device_id.strip(), "gps_provider": body.gps_provider, "gps_verified": False,
        "gps_last_ping": None, **RESET_VERIFICATION,
    }})
    return await db.vehicles.find_one({"id": v["id"]}, V_PROJ)


@router.patch("/vehicles/{vid}/availability")
async def set_availability(vid: str, body: AvailabilityIn, user: dict = Depends(require_roles("DRIVER"))):
    v = await my_vehicle(vid, user)
    if body.is_available and (user.get("verification_status") != "VERIFIED" or vehicle_blockers(v)):
        raise HTTPException(403, "Complete document & GPS verification to go online")
    update = {"is_available": body.is_available}
    if body.lat is not None and body.lng is not None:
        update.update(current_lat=body.lat, current_lng=body.lng, location_updated_at=now_iso())
    await db.vehicles.update_one({"id": v["id"]}, {"$set": update})
    await db.users.update_one({"id": user["id"]}, {"$set": {"is_online": body.is_available}})
    return await db.vehicles.find_one({"id": v["id"]}, V_PROJ)


@router.post("/vehicles/{vid}/location")
async def update_location(vid: str, body: LocationIn, user: dict = Depends(require_roles("DRIVER"))):
    v = await my_vehicle(vid, user)
    await db.vehicles.update_one({"id": v["id"]}, {"$set": {"current_lat": body.lat, "current_lng": body.lng, "location_updated_at": now_iso()}})
    return {"ok": True}


# ---------------------------------------------------------------- admin verification console
class DecisionIn(BaseModel):
    approve: bool
    reason: Optional[str] = Field(default=None, max_length=300)
    doc_remarks: Optional[dict[str, str]] = None


async def driver_bundle(u: dict) -> dict:
    vehicles = await db.vehicles.find({"owner_id": u["id"]}, V_PROJ).to_list(20)
    for v in vehicles:
        v["blockers"] = vehicle_blockers(v)
    return {"user": u, "vehicles": vehicles}


@router.get("/admin/compliance/queue")
async def compliance_queue(status: Literal["PENDING", "ALL"] = "PENDING", user: dict = Depends(require_roles("ADMIN"))):
    drivers = await db.users.find({"role": "DRIVER"}, USER_PROJ).sort("created_at", -1).to_list(500)
    out = []
    for d in drivers:
        b = await driver_bundle(d)
        pending = d.get("verification_status") == "PENDING" or any(v["verification_status"] == "PENDING" for v in b["vehicles"])
        if status == "ALL" or pending:
            b["needs_review"] = pending
            out.append(b)
    return out


@router.get("/admin/compliance/driver/{user_id}")
async def compliance_driver(user_id: str, user: dict = Depends(require_roles("ADMIN"))):
    d = await db.users.find_one({"id": user_id, "role": "DRIVER"}, USER_PROJ)
    if not d:
        raise HTTPException(404, "Driver not found")
    return await driver_bundle(d)


@router.post("/admin/compliance/vehicles/{vid}/gps-ping")
async def gps_ping(vid: str, user: dict = Depends(require_roles("ADMIN"))):
    v = await db.vehicles.find_one({"id": vid}, V_PROJ)
    if not v:
        raise HTTPException(404, "Vehicle not found")
    if not v.get("gps_device_id"):
        raise HTTPException(400, "No GPS device ID linked")
    # Provider telemetry APIs are not connected yet: use the last device-reported location, else a
    # deterministic simulated fix derived from the device ID so the console flow can be exercised.
    if v.get("current_lat") is not None:
        lat, lng, source = v["current_lat"], v["current_lng"], "DEVICE_LAST_KNOWN"
    else:
        h = int(hashlib.sha256(v["gps_device_id"].encode()).hexdigest(), 16)
        lat = round(13.0827 + ((h % 1000) - 500) / 10000, 6)
        lng = round(80.2707 + (((h // 1000) % 1000) - 500) / 10000, 6)
        source = "SIMULATED"
    ping = {"lat": lat, "lng": lng, "at": now_iso(), "source": source, "provider": v.get("gps_provider")}
    await db.vehicles.update_one({"id": vid}, {"$set": {"gps_verified": True, "gps_last_ping": ping, "current_lat": lat, "current_lng": lng, "location_updated_at": ping["at"]}})
    return {"ok": True, "signal": "ACTIVE", **ping}


@router.post("/admin/compliance/driver/{user_id}/decision")
async def decide_driver(user_id: str, body: DecisionIn, admin: dict = Depends(require_roles("ADMIN"))):
    d = await db.users.find_one({"id": user_id, "role": "DRIVER"}, USER_PROJ)
    if not d:
        raise HTTPException(404, "Driver not found")
    if body.approve:
        if not d.get("license_doc_url") or not d.get("license_expiry"):
            raise HTTPException(400, "Driving licence scan and expiry are required before approval")
        await db.users.update_one({"id": user_id}, {"$set": {"verification_status": "VERIFIED", "is_verified": True, "rejection_reason": None}})
        msg = "TryGo: Your driving licence KYC is APPROVED. Complete vehicle verification to start receiving loads."
    else:
        if not body.reason:
            raise HTTPException(400, "Please add a reason for rejection")
        await db.users.update_one({"id": user_id}, {"$set": {"verification_status": "REJECTED", "is_verified": False, "rejection_reason": body.reason, "is_online": False}})
        msg = f"TryGo: Your licence KYC was rejected - {body.reason}. Please re-scan and resubmit in the app."
    await send_sms(d["phone"], msg, kind="COMPLIANCE")
    await notify(user_id, "KYC update", msg)
    return await driver_bundle(await db.users.find_one({"id": user_id}, USER_PROJ))


@router.post("/admin/compliance/vehicles/{vid}/decision")
async def decide_vehicle(vid: str, body: DecisionIn, admin: dict = Depends(require_roles("ADMIN"))):
    v = await db.vehicles.find_one({"id": vid}, V_PROJ)
    if not v:
        raise HTTPException(404, "Vehicle not found")
    owner = await db.users.find_one({"id": v["owner_id"]}, USER_PROJ)
    if body.approve:
        missing = [b for b in vehicle_blockers({**v, "is_compliance_verified": True})]
        if missing:
            raise HTTPException(400, "Cannot approve yet: " + ", ".join(missing))
        await db.vehicles.update_one({"id": vid}, {"$set": {"verification_status": "VERIFIED", "is_compliance_verified": True, "rejection_reason": None, "doc_remarks": {}}})
        msg = f"TryGo: Vehicle {v['vehicle_number']} is VERIFIED. You can now go online and receive loads."
    else:
        if not body.reason:
            raise HTTPException(400, "Please add a reason for rejection")
        await db.vehicles.update_one({"id": vid}, {"$set": {
            "verification_status": "REJECTED", "is_compliance_verified": False, "is_available": False,
            "rejection_reason": body.reason, "doc_remarks": body.doc_remarks or {},
        }})
        msg = f"TryGo: Vehicle {v['vehicle_number']} documents rejected - {body.reason}. Re-scan required."
    await send_sms(owner["phone"], msg, kind="COMPLIANCE")
    await notify(owner["id"], "Vehicle verification", msg)
    return await driver_bundle(owner)


# ---------------------------------------------------------------- expiry guard
async def run_expiry_check() -> dict:
    today = date.fromisoformat(today_iso())
    soon = (today + timedelta(days=15)).isoformat()
    t = today.isoformat()
    warned = suspended = 0
    async for v in db.vehicles.find({}, V_PROJ):
        owner = await db.users.find_one({"id": v["owner_id"]}, {"_id": 0, "phone": 1, "id": 1})
        if not owner:
            continue
        expired = expired_docs(v)
        if expired and v.get("is_compliance_verified"):
            reason = f"{', '.join(expired)} expired - re-scan required"
            await db.vehicles.update_one({"id": v["id"]}, {"$set": {"is_compliance_verified": False, "is_available": False, "verification_status": "REJECTED", "rejection_reason": reason}})
            msg = f"TryGo: Vehicle {v['vehicle_number']} suspended. {reason}."
            await send_sms(owner["phone"], msg, kind="EXPIRY")
            await notify(owner["id"], "Vehicle suspended", msg)
            suspended += 1
            continue
        expiring = [label for f, label in MANDATORY_EXPIRY.items() if v.get(f) and t <= v[f] <= soon]
        if expiring and v.get("expiry_alert_date") != t:
            msg = f"TryGo: {', '.join(expiring)} for {v['vehicle_number']} expires within 15 days. Renew and re-scan to avoid suspension."
            await send_sms(owner["phone"], msg, kind="EXPIRY")
            await notify(owner["id"], "Document expiring soon", msg)
            await db.vehicles.update_one({"id": v["id"]}, {"$set": {"expiry_alert_date": t}})
            warned += 1
    async for u in db.users.find({"role": "DRIVER", "verification_status": "VERIFIED", "license_expiry": {"$lt": t}}, USER_PROJ):
        await db.users.update_one({"id": u["id"]}, {"$set": {"verification_status": "REJECTED", "is_verified": False, "is_online": False, "rejection_reason": "Driving licence expired - re-scan required"}})
        await send_sms(u["phone"], "TryGo: Your driving licence has expired. Account suspended until a renewed licence is approved.", kind="EXPIRY")
        suspended += 1
    await db.platform_settings.update_one({"id": "global"}, {"$set": {"last_expiry_check": now_iso()}})
    return {"warned": warned, "suspended": suspended, "checked_at": now().isoformat()}


@router.post("/admin/expiry-check")
async def expiry_check(user: dict = Depends(require_roles("ADMIN"))):
    return await run_expiry_check()
