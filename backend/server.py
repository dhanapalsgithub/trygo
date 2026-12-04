import asyncio
import logging
import os
from contextlib import suppress
from datetime import timedelta

from fastapi import FastAPI
from pymongo import ASCENDING, DESCENDING, IndexModel
from starlette.concurrency import run_in_threadpool
from starlette.middleware.cors import CORSMiddleware

from core import DEFAULT_FARE_RULES, DEFAULT_SETTINGS, db, client, hash_password, init_storage, now, now_iso, verify_password
from routes_admin import router as admin_router
from routes_auth import new_user_doc, router as auth_router
from routes_compliance import router as compliance_router, run_expiry_check
from routes_loads import router as loads_router
from routes_payments import router as payments_router

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)

INDEXES: dict[str, list[IndexModel]] = {
    "users": [IndexModel([("id", ASCENDING)], name="id", unique=True), IndexModel([("phone", ASCENDING)], name="phone", unique=True), IndexModel([("role", ASCENDING), ("verification_status", ASCENDING)], name="role_status")],
    "vehicles": [IndexModel([("id", ASCENDING)], name="id", unique=True), IndexModel([("owner_id", ASCENDING)], name="owner"), IndexModel([("vehicle_number", ASCENDING)], name="number", unique=True), IndexModel([("verification_status", ASCENDING)], name="vstatus")],
    "loads": [IndexModel([("id", ASCENDING)], name="id", unique=True), IndexModel([("shipper_id", ASCENDING), ("created_at", DESCENDING)], name="shipper"), IndexModel([("assigned_driver_id", ASCENDING), ("status", ASCENDING)], name="driver_status"), IndexModel([("status", ASCENDING), ("created_at", DESCENDING)], name="status")],
    "payments_ledger": [IndexModel([("id", ASCENDING)], name="id", unique=True), IndexModel([("razorpay_order_id", ASCENDING)], name="order", sparse=True), IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)], name="user")],
    "sms_logs": [IndexModel([("sent_at", DESCENDING)], name="sent_at")],
    "otp_codes": [IndexModel([("phone", ASCENDING), ("purpose", ASCENDING), ("created_at", DESCENDING)], name="phone_purpose")],
    "phone_verifications": [IndexModel([("id", ASCENDING)], name="id", unique=True)],
    "login_attempts": [IndexModel([("phone", ASCENDING)], name="phone", unique=True)],
    "files": [IndexModel([("path", ASCENDING)], name="path", unique=True)],
    "notifications": [IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)], name="user")],
    "sos_alerts": [IndexModel([("status", ASCENDING), ("created_at", DESCENDING)], name="status")],
    "fare_rules": [IndexModel([("vehicle_type", ASCENDING)], name="vehicle_type", unique=True)],
    "webhook_events": [IndexModel([("event_id", ASCENDING)], name="event_id", unique=True)],
    "platform_settings": [IndexModel([("id", ASCENDING)], name="id", unique=True)],
}


async def ensure_indexes() -> None:
    for collection, models in INDEXES.items():
        for model in models:
            try:
                await db[collection].create_indexes([model])
            except Exception as exc:
                logger.error("ensure_indexes(%s.%s): %s", collection, model.document["name"], exc)


async def seed() -> None:
    await db.platform_settings.update_one({"id": "global"}, {"$setOnInsert": {**DEFAULT_SETTINGS, "updated_at": now_iso()}}, upsert=True)
    for rule in DEFAULT_FARE_RULES:
        await db.fare_rules.update_one({"vehicle_type": rule["vehicle_type"]}, {"$setOnInsert": {**rule, "id": rule["vehicle_type"], "updated_at": now_iso()}}, upsert=True)
    admin_phone, admin_pw = os.environ["ADMIN_PHONE"], os.environ["ADMIN_PASSWORD"]
    existing = await db.users.find_one({"phone": admin_phone})
    if not existing:
        await db.users.insert_one(new_user_doc("TryGo Admin", admin_phone, "ADMIN", admin_pw))
    elif not verify_password(admin_pw, existing["password_hash"]):
        await db.users.update_one({"phone": admin_phone}, {"$set": {"password_hash": hash_password(admin_pw), "role": "ADMIN"}})
    # Demo accounts so every role can be explored right away
    demo = [("Ravi Traders", "+919000000002", "SHIPPER", "Shipper@123"), ("Murugan K", "+919000000003", "DRIVER", "Driver@123")]
    for name, phone, role, pw in demo:
        if await db.users.find_one({"phone": phone}, {"_id": 1}):
            continue
        u = new_user_doc(name, phone, role, pw)
        if role == "DRIVER":
            exp = (now() + timedelta(days=365)).date().isoformat()
            u.update(license_number="TN0120190001234", license_expiry=exp, verification_status="VERIFIED", is_verified=True)
            await db.vehicles.insert_one({
                "id": "demo-vehicle-1", "owner_id": u["id"], "vehicle_number": "TN01AB1234", "vehicle_type": "TRUCK_14FT", "capacity_tons": 7,
                "rc_doc_url": "seed", "permit_doc_url": "seed", "permit_expiry": exp, "insurance_doc_url": "seed", "insurance_expiry": exp,
                "fc_doc_url": "seed", "fc_expiry": exp, "gps_device_id": "FX-88231045", "gps_provider": "Fleetx", "gps_verified": True,
                "gps_last_ping": None, "verification_status": "VERIFIED", "rejection_reason": None, "doc_remarks": {},
                "is_compliance_verified": True, "is_available": False, "current_lat": 13.0827, "current_lng": 80.2707,
                "location_updated_at": now_iso(), "created_at": now_iso(),
            })
        await db.users.insert_one(u)


async def expiry_loop():
    while True:
        try:
            await run_expiry_check()
        except Exception as exc:
            logger.error("expiry check failed: %s", exc)
        await asyncio.sleep(6 * 3600)


app = FastAPI(title="TryGo API")


@app.get("/health", include_in_schema=False)
@app.head("/health", include_in_schema=False)
async def health():
    return {"status": "ok"}


@app.get("/api/")
async def root():
    return {"app": "TryGo", "tagline": "Shift your Load"}


for r in (auth_router, compliance_router, loads_router, admin_router, payments_router):
    app.include_router(r)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=False,
    allow_origins=os.environ.get("CORS_ORIGINS", "*").split(","),
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
async def startup():
    app.state.index_task = asyncio.create_task(ensure_indexes())
    await seed()
    app.state.expiry_task = asyncio.create_task(expiry_loop())
    try:
        await run_in_threadpool(init_storage)
    except Exception as exc:
        logger.error("storage init failed: %s", exc)


@app.on_event("shutdown")
async def shutdown():
    for t in (app.state.index_task, app.state.expiry_task):
        t.cancel()
        with suppress(asyncio.CancelledError):
            await t
    client.close()
