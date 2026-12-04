import os
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from core import (USER_PROJ, VEHICLE_TYPES, current_user, db, get_settings, normalize_phone, now_iso, require_roles,
                  twilio_configured)
from routes_compliance import eligible_vehicle

router = APIRouter(prefix="/api", tags=["admin"])


class SettingsIn(BaseModel):
    is_automated_marketplace: Optional[bool] = None
    default_commission_percent: Optional[float] = Field(default=None, ge=0, le=50)
    advance_percent: Optional[float] = Field(default=None, ge=0, le=100)
    sms_gateway_active: Optional[bool] = None
    admin_alert_phone: Optional[str] = None


class FareIn(BaseModel):
    base_fare: float = Field(ge=0)
    per_km_rate: float = Field(ge=0)
    min_fare_cap: float = Field(ge=0)
    max_fare_cap: float = Field(gt=0)
    waiting_charge_per_hour: float = Field(default=0, ge=0)


def integrations() -> dict:
    key = os.environ.get("RAZORPAY_KEY_ID") or ""
    return {
        "razorpay_configured": bool(key and os.environ.get("RAZORPAY_KEY_SECRET")),
        "razorpay_mode": "live" if key.startswith("rzp_live") else "test",
        "razorpay_webhook_configured": bool(os.environ.get("RAZORPAY_WEBHOOK_SECRET")),
        "sms_configured": twilio_configured(),
        "maps_configured": bool(os.environ.get("GOOGLE_MAPS_API_KEY")),
    }


@router.get("/settings/public")
async def public_settings(user: dict = Depends(current_user)):
    s = await get_settings()
    return {k: s[k] for k in ("is_automated_marketplace", "default_commission_percent", "advance_percent")} | {"razorpay_configured": integrations()["razorpay_configured"]}


@router.get("/admin/settings")
async def admin_settings(user: dict = Depends(require_roles("ADMIN"))):
    return {**(await get_settings()), "integrations": integrations()}


@router.put("/admin/settings")
async def update_settings(body: SettingsIn, user: dict = Depends(require_roles("ADMIN"))):
    data = body.model_dump(exclude_none=True)
    if "admin_alert_phone" in data:
        data["admin_alert_phone"] = normalize_phone(data["admin_alert_phone"])
    data["updated_at"] = now_iso()
    await db.platform_settings.update_one({"id": "global"}, {"$set": data}, upsert=True)
    return {**(await get_settings()), "integrations": integrations()}


@router.get("/fare-rules")
async def fare_rules(user: dict = Depends(current_user)):
    rules = await db.fare_rules.find({}, {"_id": 0}).to_list(50)
    return sorted(rules, key=lambda r: VEHICLE_TYPES.index(r["vehicle_type"]) if r["vehicle_type"] in VEHICLE_TYPES else 99)


@router.put("/admin/fare-rules/{vehicle_type}")
async def update_fare_rule(vehicle_type: str, body: FareIn, user: dict = Depends(require_roles("ADMIN"))):
    if body.min_fare_cap > body.max_fare_cap:
        raise HTTPException(400, "Minimum fare cannot exceed maximum fare")
    res = await db.fare_rules.update_one({"vehicle_type": vehicle_type}, {"$set": {**body.model_dump(), "updated_at": now_iso()}})
    if not res.matched_count:
        raise HTTPException(404, "Unknown vehicle type")
    return await db.fare_rules.find_one({"vehicle_type": vehicle_type}, {"_id": 0})


@router.get("/admin/stats")
async def stats(user: dict = Depends(require_roles("ADMIN"))):
    c = db.loads.count_documents
    pending_kyc = await db.users.count_documents({"role": "DRIVER", "verification_status": "PENDING"})
    pending_veh = await db.vehicles.count_documents({"verification_status": "PENDING"})
    agg = await db.loads.aggregate([{"$match": {"status": "DELIVERED"}}, {"$group": {"_id": None, "gmv": {"$sum": "$quoted_price"}, "commission": {"$sum": "$commission_amount"}}}]).to_list(1)
    return {
        "pending_dispatch": await c({"status": "PENDING_ADMIN"}), "live_marketplace": await c({"status": "LIVE_MARKETPLACE"}),
        "active_trips": await c({"status": {"$in": ["ASSIGNED", "IN_TRANSIT"]}}), "delivered": await c({"status": "DELIVERED"}),
        "pending_verifications": pending_kyc + pending_veh, "active_sos": await db.sos_alerts.count_documents({"status": "ACTIVE"}),
        "drivers_online": await db.vehicles.count_documents({"is_available": True}),
        "gmv": round(agg[0]["gmv"], 2) if agg else 0, "commission_earned": round(agg[0]["commission"], 2) if agg else 0,
    }


@router.get("/admin/eligible-drivers")
async def eligible_drivers(vehicle_type: Optional[str] = None, user: dict = Depends(require_roles("ADMIN"))):
    busy = set(await db.loads.distinct("assigned_vehicle_id", {"status": {"$in": ["ASSIGNED", "IN_TRANSIT"]}}))
    out = []
    async for d in db.users.find({"role": "DRIVER", "verification_status": "VERIFIED"}, USER_PROJ):
        vehicles = await db.vehicles.find({"owner_id": d["id"]}, {"_id": 0}).to_list(20)
        for v in vehicles:
            if v["id"] in busy or (vehicle_type and v["vehicle_type"] != vehicle_type):
                continue
            if eligible_vehicle(d, [v]):
                out.append({"driver_id": d["id"], "name": d["name"], "phone": d["phone"], "vehicle_id": v["id"],
                            "vehicle_number": v["vehicle_number"], "vehicle_type": v["vehicle_type"], "capacity_tons": v["capacity_tons"],
                            "is_available": v["is_available"], "current_lat": v.get("current_lat"), "current_lng": v.get("current_lng")})
    return sorted(out, key=lambda x: not x["is_available"])


@router.get("/admin/sms-logs")
async def sms_logs(limit: int = 100, user: dict = Depends(require_roles("ADMIN"))):
    return await db.sms_logs.find({}, {"_id": 0}).sort("sent_at", -1).limit(min(limit, 300)).to_list(300)


@router.get("/admin/users")
async def users(role: Optional[str] = None, user: dict = Depends(require_roles("ADMIN"))):
    q = {"role": role} if role else {}
    return await db.users.find(q, USER_PROJ).sort("created_at", -1).limit(300).to_list(300)
