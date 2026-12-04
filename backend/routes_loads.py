import random
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field

from core import (CITIES, USER_PROJ, admin_phones, city, compute_fare, current_user, db, get_fare_rule, get_settings,
                  new_id, notify, now_iso, require_roles, road_distance_km, send_sms, travel_hours)
from routes_compliance import eligible_vehicle

router = APIRouter(prefix="/api", tags=["loads"])

OPEN = ["PENDING_ADMIN", "LIVE_MARKETPLACE"]
ACTIVE = ["ASSIGNED", "IN_TRANSIT"]
DONE = ["DELIVERED", "CANCELLED"]
STAGES = ["ASSIGNED", "REACHED_PICKUP", "LOADED", "IN_TRANSIT", "ARRIVED", "DELIVERED"]
L_PROJ = {"_id": 0}


class QuoteIn(BaseModel):
    pickup_city: str
    drop_city: str
    vehicle_type: str


class LoadIn(QuoteIn):
    pickup_address: str = Field(min_length=3, max_length=200)
    drop_address: str = Field(min_length=3, max_length=200)
    material_type: str = Field(min_length=2, max_length=60)
    weight: float = Field(gt=0, le=60)
    scheduled_at: str = Field(min_length=10, max_length=40)
    notes: Optional[str] = Field(default=None, max_length=300)


class AssignIn(BaseModel):
    driver_id: str
    vehicle_id: str
    quoted_price: Optional[float] = Field(default=None, gt=0)


class StageIn(BaseModel):
    stage: Literal["REACHED_PICKUP", "LOADED", "IN_TRANSIT", "ARRIVED"]


class DeliverIn(BaseModel):
    otp: str = Field(min_length=4, max_length=6)
    pod_url: Optional[str] = None


class CancelIn(BaseModel):
    reason: Optional[str] = Field(default=None, max_length=200)


class SosIn(BaseModel):
    lat: Optional[float] = None
    lng: Optional[float] = None
    message: Optional[str] = Field(default=None, max_length=200)


async def build_quote(body: QuoteIn) -> dict:
    p, d = city(body.pickup_city), city(body.drop_city)
    if p["name"] == d["name"]:
        km = 25.0  # intra-city default
    else:
        km = road_distance_km(p["lat"], p["lng"], d["lat"], d["lng"])
    rule = await get_fare_rule(body.vehicle_type)
    return {"pickup": p, "drop": d, "duration_hours": travel_hours(km), "vehicle_label": rule.get("label"), **compute_fare(rule, km)}


@router.get("/maps/cities")
async def cities(user: dict = Depends(current_user)):
    return [{"name": n, "lat": la, "lng": ln} for n, la, ln in CITIES]


@router.post("/loads/quote")
async def quote(body: QuoteIn, user: dict = Depends(current_user)):
    return await build_quote(body)


def short(load_id: str) -> str:
    return "TG" + load_id[:6].upper()


@router.post("/loads", status_code=201)
async def create_load(body: LoadIn, user: dict = Depends(require_roles("SHIPPER"))):
    q = await build_quote(body)
    settings = await get_settings()
    status = "LIVE_MARKETPLACE" if settings["is_automated_marketplace"] else "PENDING_ADMIN"
    doc = {
        "id": new_id(), "shipper_id": user["id"], "assigned_driver_id": None, "assigned_vehicle_id": None,
        "pickup_city": q["pickup"]["name"], "pickup_address": body.pickup_address.strip(), "pickup_lat": q["pickup"]["lat"], "pickup_lng": q["pickup"]["lng"],
        "drop_city": q["drop"]["name"], "drop_address": body.drop_address.strip(), "drop_lat": q["drop"]["lat"], "drop_lng": q["drop"]["lng"],
        "distance_km": q["distance_km"], "duration_hours": q["duration_hours"], "material_type": body.material_type.strip(), "weight": body.weight,
        "vehicle_type_required": body.vehicle_type, "quoted_price": q["fare"], "commission_amount": 0.0, "driver_payout": 0.0,
        "status": status, "trip_stage": None, "delivery_otp": None, "sos_triggered": False, "scheduled_at": body.scheduled_at,
        "notes": body.notes, "amount_paid": 0.0, "payment_status": "UNPAID", "pod_url": None,
        "timeline": [{"event": "POSTED", "at": now_iso()}], "created_at": now_iso(), "updated_at": now_iso(),
    }
    await db.loads.insert_one(doc)
    mode = "live on the Load Board" if status == "LIVE_MARKETPLACE" else "sent to TryGo dispatch"
    await send_sms(user["phone"], f"TryGo: Load {short(doc['id'])} {q['pickup']['name']} -> {q['drop']['name']} posted and {mode}. Estimated fare Rs.{q['fare']}.", kind="BOOKING")
    doc.pop("_id", None)
    return doc


def public_load(load: dict, user: dict) -> dict:
    out = dict(load)
    if not (user["role"] == "ADMIN" or load["shipper_id"] == user["id"]):
        out.pop("delivery_otp", None)
    out["ref"] = short(load["id"])
    return out


@router.get("/loads")
async def list_loads(scope: str = "all", user: dict = Depends(current_user)):
    role = user["role"]
    q: dict = {}
    if role == "SHIPPER":
        q["shipper_id"] = user["id"]
        if scope == "active":
            q["status"] = {"$in": OPEN + ACTIVE}
        elif scope == "history":
            q["status"] = {"$in": DONE}
    elif role == "DRIVER":
        if scope == "available":
            settings = await get_settings()
            q["status"] = "LIVE_MARKETPLACE" if settings["is_automated_marketplace"] else {"$in": OPEN}
        elif scope == "active":
            q.update(assigned_driver_id=user["id"], status={"$in": ACTIVE})
        else:
            q.update(assigned_driver_id=user["id"], status={"$in": DONE})
    else:
        mapping = {"pending": "PENDING_ADMIN", "live": "LIVE_MARKETPLACE", "active": {"$in": ACTIVE}, "history": {"$in": DONE}}
        if scope in mapping:
            q["status"] = mapping[scope]
    loads = await db.loads.find(q, L_PROJ).sort("created_at", -1).limit(200).to_list(200)
    return [public_load(x, user) for x in loads]


async def get_load_for(load_id: str, user: dict) -> dict:
    load = await db.loads.find_one({"id": load_id}, L_PROJ)
    if not load:
        raise HTTPException(404, "Load not found")
    role = user["role"]
    allowed = role == "ADMIN" or load["shipper_id"] == user["id"] or load.get("assigned_driver_id") == user["id"] or (role == "DRIVER" and load["status"] in OPEN)
    if not allowed:
        raise HTTPException(403, "Not allowed")
    return load


@router.get("/loads/{load_id}")
async def load_detail(load_id: str, user: dict = Depends(current_user)):
    load = await get_load_for(load_id, user)
    out = public_load(load, user)
    settings = await get_settings()
    out["is_automated_marketplace"] = settings["is_automated_marketplace"]
    out["advance_percent"] = settings["advance_percent"]
    is_party = user["role"] == "ADMIN" or user["id"] in (load["shipper_id"], load.get("assigned_driver_id"))
    if is_party and load.get("assigned_driver_id"):
        d = await db.users.find_one({"id": load["assigned_driver_id"]}, {"_id": 0, "name": 1, "phone": 1, "verification_status": 1, "license_number": 1})
        v = await db.vehicles.find_one({"id": load["assigned_vehicle_id"]}, {"_id": 0, "vehicle_number": 1, "vehicle_type": 1, "gps_device_id": 1, "gps_provider": 1, "is_compliance_verified": 1, "current_lat": 1, "current_lng": 1, "location_updated_at": 1, "permit_expiry": 1})
        out["driver"], out["vehicle"] = d, v
    s = await db.users.find_one({"id": load["shipper_id"]}, {"_id": 0, "name": 1, "phone": 1})
    if not is_party and s:
        s = {"name": s["name"]}
    out["shipper"] = s
    return out


async def driver_eligibility(driver_id: str, vehicle_id: str | None = None) -> tuple[dict, dict]:
    d = await db.users.find_one({"id": driver_id, "role": "DRIVER"}, USER_PROJ)
    if not d:
        raise HTTPException(404, "Driver not found")
    vq = {"owner_id": driver_id}
    if vehicle_id:
        vq["id"] = vehicle_id
    vehicles = await db.vehicles.find(vq, {"_id": 0}).to_list(20)
    v = eligible_vehicle(d, vehicles)
    if not v:
        raise HTTPException(403, "Driver or vehicle is not compliance-verified (documents / GPS)")
    if await db.loads.find_one({"assigned_vehicle_id": v["id"], "status": {"$in": ACTIVE}}, {"_id": 1}):
        raise HTTPException(409, "This vehicle is already on an active trip")
    return d, v


async def announce_assignment(load: dict, d: dict, v: dict, price: float):
    s = await db.users.find_one({"id": load["shipper_id"]}, USER_PROJ)
    ref = short(load["id"])
    await send_sms(d["phone"], f"TryGo trip {ref}: Pickup {load['pickup_address']}, {load['pickup_city']} -> Drop {load['drop_address']}, {load['drop_city']} on {load['scheduled_at'][:16]}. Shipper {s['name']} {s['phone']}. Freight Rs.{round(price)}.", kind="DISPATCH")
    await send_sms(s["phone"], f"TryGo: Load {ref} assigned. Driver {d['name']} {d['phone']}, vehicle {v['vehicle_number']}. Freight Rs.{round(price)}.", kind="BOOKING")
    await notify(d["id"], "New trip assigned", f"{load['pickup_city']} → {load['drop_city']} · ₹{round(price)}", load["id"])
    await notify(s["id"], "Lorry assigned", f"{d['name']} · {v['vehicle_number']}", load["id"])


@router.post("/admin/loads/{load_id}/assign")
async def assign_load(load_id: str, body: AssignIn, admin: dict = Depends(require_roles("ADMIN"))):
    load = await db.loads.find_one({"id": load_id}, L_PROJ)
    if not load:
        raise HTTPException(404, "Load not found")
    reassign = load["status"] == "ASSIGNED" and load.get("trip_stage") == "ASSIGNED"
    if load["status"] not in OPEN and not reassign:
        raise HTTPException(409, "Load can no longer be assigned")
    d, v = await driver_eligibility(body.driver_id, body.vehicle_id)
    price = body.quoted_price or load["quoted_price"]
    res = await db.loads.update_one({"id": load_id, "status": load["status"]}, {"$set": {
        "assigned_driver_id": d["id"], "assigned_vehicle_id": v["id"], "quoted_price": price, "status": "ASSIGNED",
        "trip_stage": "ASSIGNED", "assigned_by": "ADMIN", "updated_at": now_iso()},
        "$push": {"timeline": {"event": "ASSIGNED", "at": now_iso(), "by": "ADMIN"}}})
    if not res.modified_count:
        raise HTTPException(409, "Load changed, refresh and try again")
    await announce_assignment(load, d, v, price)
    return await load_detail(load_id, admin)


@router.post("/loads/{load_id}/book")
async def book_load(load_id: str, user: dict = Depends(require_roles("DRIVER"))):
    settings = await get_settings()
    if not settings["is_automated_marketplace"]:
        raise HTTPException(403, "Self-booking is off. TryGo admin assigns trips in manual dispatch mode.")
    d, v = await driver_eligibility(user["id"])
    load = await db.loads.find_one({"id": load_id}, L_PROJ)
    if not load:
        raise HTTPException(404, "Load not found")
    if v["vehicle_type"] != load["vehicle_type_required"]:
        raise HTTPException(400, "Your vehicle type does not match this load")
    res = await db.loads.update_one({"id": load_id, "status": "LIVE_MARKETPLACE"}, {"$set": {
        "assigned_driver_id": d["id"], "assigned_vehicle_id": v["id"], "status": "ASSIGNED", "trip_stage": "ASSIGNED",
        "assigned_by": "MARKETPLACE", "updated_at": now_iso()}, "$push": {"timeline": {"event": "BOOKED", "at": now_iso(), "by": "DRIVER"}}})
    if not res.modified_count:
        raise HTTPException(409, "Sorry, this load was just booked by someone else")
    await announce_assignment(load, d, v, load["quoted_price"])
    return await load_detail(load_id, user)


@router.post("/loads/{load_id}/stage")
async def update_stage(load_id: str, body: StageIn, user: dict = Depends(require_roles("DRIVER"))):
    load = await db.loads.find_one({"id": load_id, "assigned_driver_id": user["id"]}, L_PROJ)
    if not load or load["status"] not in ACTIVE:
        raise HTTPException(404, "Active trip not found")
    cur = STAGES.index(load.get("trip_stage") or "ASSIGNED")
    if STAGES.index(body.stage) != cur + 1:
        raise HTTPException(400, f"Next step should be {STAGES[cur + 1]}")
    update = {"trip_stage": body.stage, "updated_at": now_iso()}
    if body.stage == "IN_TRANSIT":
        update["status"] = "IN_TRANSIT"
    if body.stage == "ARRIVED":
        otp = f"{random.SystemRandom().randint(0, 9999):04d}"
        update["delivery_otp"] = otp
        s = await db.users.find_one({"id": load["shipper_id"]}, USER_PROJ)
        await send_sms(s["phone"], f"TryGo: Lorry arrived at drop for load {short(load_id)}. Share delivery OTP {otp} with the driver only after unloading.", kind="DELIVERY_OTP")
        await notify(s["id"], "Lorry arrived at drop", f"Delivery OTP: {otp}", load_id)
    await db.loads.update_one({"id": load_id}, {"$set": update, "$push": {"timeline": {"event": body.stage, "at": now_iso()}}})
    return await load_detail(load_id, user)


@router.post("/loads/{load_id}/deliver")
async def deliver(load_id: str, body: DeliverIn, user: dict = Depends(require_roles("DRIVER"))):
    load = await db.loads.find_one({"id": load_id, "assigned_driver_id": user["id"]}, L_PROJ)
    if not load or load.get("trip_stage") != "ARRIVED":
        raise HTTPException(400, "Mark 'Arrived at drop' first")
    if body.otp.strip() != load.get("delivery_otp"):
        raise HTTPException(400, "Incorrect delivery OTP")
    settings = await get_settings()
    price = float(load["quoted_price"])
    pct = settings["default_commission_percent"] if load.get("assigned_by") == "MARKETPLACE" or settings["is_automated_marketplace"] else 0.0
    commission = round(price * pct / 100, 2)
    payout = round(price - commission, 2)
    res = await db.loads.update_one({"id": load_id, "status": {"$ne": "DELIVERED"}}, {"$set": {
        "status": "DELIVERED", "trip_stage": "DELIVERED", "commission_amount": commission, "driver_payout": payout,
        "pod_url": body.pod_url, "delivered_at": now_iso(), "updated_at": now_iso()}, "$push": {"timeline": {"event": "DELIVERED", "at": now_iso()}}})
    if res.modified_count:
        await db.users.update_one({"id": user["id"]}, {"$inc": {"wallet_balance": payout}})
        base = {"load_id": load_id, "user_id": user["id"], "razorpay_order_id": None, "razorpay_payment_id": None, "status": "SUCCESS", "created_at": now_iso()}
        await db.payments_ledger.insert_one({**base, "id": new_id(), "amount": price, "transaction_type": "DRIVER_PAYOUT", "direction": "CREDIT", "note": f"Trip {short(load_id)} freight"})
        if commission:
            await db.payments_ledger.insert_one({**base, "id": new_id(), "amount": commission, "transaction_type": "COMMISSION_DEDUCTION", "direction": "DEBIT", "note": f"Platform commission {pct}%"})
        s = await db.users.find_one({"id": load["shipper_id"]}, USER_PROJ)
        await send_sms(s["phone"], f"TryGo: Load {short(load_id)} delivered successfully. Thank you for shipping with TryGo!", kind="DELIVERY")
        await notify(s["id"], "Delivered", f"Load {short(load_id)} delivered", load_id)
    return await load_detail(load_id, user)


@router.post("/loads/{load_id}/cancel")
async def cancel(load_id: str, body: CancelIn, user: dict = Depends(require_roles("SHIPPER", "ADMIN"))):
    load = await get_load_for(load_id, user)
    if user["role"] == "SHIPPER" and load["shipper_id"] != user["id"]:
        raise HTTPException(403, "Not allowed")
    if load["status"] not in OPEN and not (load["status"] == "ASSIGNED" and load.get("trip_stage") in ("ASSIGNED", "REACHED_PICKUP")):
        raise HTTPException(409, "Trip already started, contact TryGo support")
    await db.loads.update_one({"id": load_id}, {"$set": {"status": "CANCELLED", "cancel_reason": body.reason, "updated_at": now_iso()}, "$push": {"timeline": {"event": "CANCELLED", "at": now_iso(), "by": user["role"]}}})
    if load.get("assigned_driver_id"):
        d = await db.users.find_one({"id": load["assigned_driver_id"]}, USER_PROJ)
        await send_sms(d["phone"], f"TryGo: Trip {short(load_id)} has been cancelled.", kind="DISPATCH")
        await notify(d["id"], "Trip cancelled", short(load_id), load_id)
    return await load_detail(load_id, user)


@router.post("/loads/{load_id}/sos")
async def sos(load_id: str, body: SosIn, user: dict = Depends(require_roles("SHIPPER", "DRIVER"))):
    load = await get_load_for(load_id, user)
    if user["id"] not in (load["shipper_id"], load.get("assigned_driver_id")):
        raise HTTPException(403, "Not allowed")
    lat, lng = body.lat, body.lng
    if lat is None and load.get("assigned_vehicle_id"):
        v = await db.vehicles.find_one({"id": load["assigned_vehicle_id"]}, {"_id": 0, "current_lat": 1, "current_lng": 1})
        lat, lng = (v or {}).get("current_lat"), (v or {}).get("current_lng")
    alert = {"id": new_id(), "load_id": load_id, "load_ref": short(load_id), "user_id": user["id"], "user_name": user["name"],
             "user_phone": user["phone"], "role": user["role"], "lat": lat, "lng": lng, "message": body.message,
             "status": "ACTIVE", "created_at": now_iso()}
    await db.sos_alerts.insert_one(alert)
    await db.loads.update_one({"id": load_id}, {"$set": {"sos_triggered": True}, "$push": {"timeline": {"event": "SOS", "at": now_iso(), "by": user["role"]}}})
    where = f"https://maps.google.com/?q={lat},{lng}" if lat is not None else "location unavailable"
    for p in await admin_phones():
        await send_sms(p, f"TryGo SOS! {user['role']} {user['name']} ({user['phone']}) on trip {short(load_id)}. {where}", kind="SOS")
    alert.pop("_id", None)
    return alert


@router.get("/admin/sos")
async def list_sos(active: bool = True, admin: dict = Depends(require_roles("ADMIN"))):
    q = {"status": "ACTIVE"} if active else {}
    return await db.sos_alerts.find(q, {"_id": 0}).sort("created_at", -1).limit(50).to_list(50)


@router.post("/admin/sos/{sos_id}/resolve")
async def resolve_sos(sos_id: str, admin: dict = Depends(require_roles("ADMIN"))):
    res = await db.sos_alerts.update_one({"id": sos_id}, {"$set": {"status": "RESOLVED", "resolved_at": now_iso(), "resolved_by": admin["name"]}})
    if not res.matched_count:
        raise HTTPException(404, "Alert not found")
    return {"ok": True}


@router.get("/loads/{load_id}/invoice", response_class=HTMLResponse)
async def invoice(load_id: str, user: dict = Depends(require_roles("SHIPPER", "ADMIN"))):
    load = await get_load_for(load_id, user)
    s = await db.users.find_one({"id": load["shipper_id"]}, USER_PROJ)
    price = float(load["quoted_price"])
    taxable = round(price / 1.05, 2)  # GTA forward-charge 5% GST (inclusive)
    gst = round(price - taxable, 2)
    rows = "".join(f"<tr><td>{k}</td><td style='text-align:right'>{v}</td></tr>" for k, v in [
        ("Route", f"{load['pickup_city']} → {load['drop_city']} ({load['distance_km']} km)"), ("Material", f"{load['material_type']} · {load['weight']} T"),
        ("Taxable value", f"₹{taxable:,.2f}"), ("CGST 2.5%", f"₹{gst / 2:,.2f}"), ("SGST 2.5%", f"₹{gst / 2:,.2f}"),
        ("<b>Total freight</b>", f"<b>₹{price:,.2f}</b>"), ("Paid", f"₹{float(load.get('amount_paid', 0)):,.2f}"),
        ("Balance", f"₹{max(price - float(load.get('amount_paid', 0)), 0):,.2f}")])
    html = f"""<!doctype html><html><head><meta name=viewport content="width=device-width,initial-scale=1"><title>Invoice {short(load_id)}</title>
<style>body{{font-family:system-ui;color:#0F172A;max-width:640px;margin:24px auto;padding:16px}}h1{{color:#EA580C;margin:0}}table{{width:100%;border-collapse:collapse;margin-top:16px}}td{{padding:10px;border-bottom:1px solid #E2E8F0}}</style></head>
<body><h1>TryGo</h1><div>Shift your Load · Tax Invoice (GST-ready)</div><hr style="border-color:#E2E8F0">
<p><b>Invoice:</b> INV-{short(load_id)}<br><b>Date:</b> {load['created_at'][:10]}<br><b>Billed to:</b> {s['name']} ({s['phone']})<br><b>Status:</b> {load['status']}</p>
<table>{rows}</table><p style="color:#64748B;font-size:12px">SAC 996511 · Goods Transport Agency services. Add your GSTIN in settings before issuing to customers.</p>
<button onclick="window.print()" style="background:#EA580C;color:#fff;border:0;padding:12px 20px;border-radius:12px;font-size:16px">Print / Save PDF</button></body></html>"""
    return HTMLResponse(html)
