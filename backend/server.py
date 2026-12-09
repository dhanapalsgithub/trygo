import asyncio
import logging
import os
from contextlib import suppress
from datetime import timedelta

from fastapi import FastAPI
from starlette.concurrency import run_in_threadpool
from starlette.middleware.cors import CORSMiddleware

from core import DEFAULT_FARE_RULES, DEFAULT_SETTINGS, db_pool, get_db, hash_password, init_storage, new_id, now, now_iso, verify_password
from routes_admin import router as admin_router
from routes_auth import new_user_doc, router as auth_router
from routes_compliance import router as compliance_router, run_expiry_check
from routes_loads import router as loads_router
from routes_payments import router as payments_router

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)


async def ensure_tables() -> None:
    """Create necessary PostgreSQL tables safely with automatic pool reset on cache mismatch."""
    global db_pool
    for attempt in range(2):
        try:
            pool = await get_db()
            async with pool.acquire() as conn:
                await conn.execute("""
                    CREATE TABLE IF NOT EXISTS users (
                        id TEXT PRIMARY KEY,
                        name TEXT,
                        phone TEXT UNIQUE,
                        role TEXT,
                        password_hash TEXT,
                        verification_status TEXT DEFAULT 'PENDING',
                        is_verified BOOLEAN DEFAULT FALSE,
                        disabled BOOLEAN DEFAULT FALSE,
                        license_number TEXT,
                        license_expiry TEXT,
                        created_at TEXT
                    );
                """)

                await conn.execute("""
                    CREATE TABLE IF NOT EXISTS login_attempts (
                        phone TEXT PRIMARY KEY,
                        fail_count INTEGER DEFAULT 0,
                        locked_until TEXT
                    );
                """)

                await conn.execute("""
                    CREATE TABLE IF NOT EXISTS vehicles (
                        id TEXT PRIMARY KEY,
                        owner_id TEXT,
                        vehicle_number TEXT UNIQUE,
                        vehicle_type TEXT,
                        capacity_tons REAL,
                        rc_doc_url TEXT,
                        permit_doc_url TEXT,
                        permit_expiry TEXT,
                        insurance_doc_url TEXT,
                        insurance_expiry TEXT,
                        fc_doc_url TEXT,
                        fc_expiry TEXT,
                        gps_device_id TEXT,
                        gps_provider TEXT,
                        gps_verified BOOLEAN DEFAULT FALSE,
                        gps_last_ping TEXT,
                        verification_status TEXT DEFAULT 'PENDING',
                        rejection_reason TEXT,
                        doc_remarks JSONB,
                        is_compliance_verified BOOLEAN DEFAULT FALSE,
                        is_available BOOLEAN DEFAULT FALSE,
                        current_lat REAL,
                        current_lng REAL,
                        location_updated_at TEXT,
                        created_at TEXT
                    );
                """)

                await conn.execute("""
                    CREATE TABLE IF NOT EXISTS platform_settings (
                        id TEXT PRIMARY KEY,
                        is_automated_marketplace BOOLEAN,
                        default_commission_percent REAL,
                        advance_percent REAL,
                        razorpay_mode TEXT,
                        sms_gateway_active BOOLEAN,
                        admin_alert_phone TEXT,
                        updated_at TEXT
                    );
                """)

                await conn.execute("""
                    CREATE TABLE IF NOT EXISTS fare_rules (
                        id TEXT PRIMARY KEY,
                        vehicle_type TEXT UNIQUE,
                        label TEXT,
                        capacity_tons REAL,
                        base_fare REAL,
                        per_km_rate REAL,
                        min_fare_cap REAL,
                        max_fare_cap REAL,
                        waiting_charge_per_hour REAL,
                        updated_at TEXT
                    );
                """)

                await conn.execute("""
                    CREATE TABLE IF NOT EXISTS sms_logs (
                        id TEXT PRIMARY KEY,
                        recipient_phone TEXT,
                        message_body TEXT,
                        kind TEXT,
                        status TEXT,
                        error TEXT,
                        sent_at TEXT
                    );
                """)

                await conn.execute("""
                    CREATE TABLE IF NOT EXISTS notifications (
                        id TEXT PRIMARY KEY,
                        user_id TEXT,
                        title TEXT,
                        body TEXT,
                        load_id TEXT,
                        read BOOLEAN,
                        created_at TEXT
                    );
                """)
            break
        except Exception as exc:
            if "InvalidCachedStatementError" in type(exc).__name__ or "cached statement plan is invalid" in str(exc):
                if attempt == 0:
                    if db_pool:
                        await db_pool.close()
                        db_pool = None
                    continue
            raise exc


async def seed() -> None:
    pool = await get_db()
    async with pool.acquire() as conn:
        # Seed platform settings
        await conn.execute("""
            INSERT INTO platform_settings (id, is_automated_marketplace, default_commission_percent, advance_percent, razorpay_mode, sms_gateway_active, admin_alert_phone, updated_at)
            VALUES ('global', $1, $2, $3, $4, $5, $6, $7)
            ON CONFLICT (id) DO NOTHING;
        """, DEFAULT_SETTINGS["is_automated_marketplace"], DEFAULT_SETTINGS["default_commission_percent"],
             DEFAULT_SETTINGS["advance_percent"], DEFAULT_SETTINGS["razorpay_mode"],
             DEFAULT_SETTINGS["sms_gateway_active"], DEFAULT_SETTINGS["admin_alert_phone"], now_iso())

        # Seed default fare rules
        for r in DEFAULT_FARE_RULES:
            await conn.execute("""
                INSERT INTO fare_rules (id, vehicle_type, label, capacity_tons, base_fare, per_km_rate, min_fare_cap, max_fare_cap, waiting_charge_per_hour, updated_at)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                ON CONFLICT (vehicle_type) DO NOTHING;
            """, new_id(), r["vehicle_type"], r["label"], r["capacity_tons"], r["base_fare"],
                 r["per_km_rate"], r["min_fare_cap"], r["max_fare_cap"], r["waiting_charge_per_hour"], now_iso())

        admin_phone = os.environ.get("ADMIN_PHONE", "+919000000001")
        admin_pw = os.environ.get("ADMIN_PASSWORD", "Admin@123")

        existing = await conn.fetchrow("SELECT * FROM users WHERE phone = $1", admin_phone)
        if not existing:
            admin_doc = new_user_doc("TryGo Admin", admin_phone, "ADMIN", admin_pw)
            await conn.execute("""
                INSERT INTO users (id, name, phone, role, password_hash, verification_status, is_verified, disabled, created_at)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            """, admin_doc["id"], admin_doc["name"], admin_doc["phone"], admin_doc["role"],
                 admin_doc["password_hash"], admin_doc["verification_status"], admin_doc["is_verified"],
                 admin_doc["disabled"], admin_doc["created_at"])

        # Demo accounts
        demo = [("Ravi Traders", "+919000000002", "SHIPPER", "Shipper@123"), ("Murugan K", "+919000000003", "DRIVER", "Driver@123")]
        for name, phone, role, pw in demo:
            check_user = await conn.fetchrow("SELECT id FROM users WHERE phone = $1", phone)
            if check_user:
                continue
            u = new_user_doc(name, phone, role, pw)
            if role == "DRIVER":
                exp = (now() + timedelta(days=365)).date().isoformat()
                u.update(license_number="TN0120190001234", license_expiry=exp, verification_status="VERIFIED", is_verified=True)
                await conn.execute("""
                    INSERT INTO users (id, name, phone, role, password_hash, verification_status, is_verified, disabled, license_number, license_expiry, created_at)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
                """, u["id"], u["name"], u["phone"], u["role"], u["password_hash"], u["verification_status"], u["is_verified"], u["disabled"], u.get("license_number"), u.get("license_expiry"), u["created_at"])

                await conn.execute("""
                    INSERT INTO vehicles (id, owner_id, vehicle_number, vehicle_type, capacity_tons, rc_doc_url, permit_doc_url, permit_expiry, insurance_doc_url, insurance_expiry, fc_doc_url, fc_expiry, gps_device_id, gps_provider, gps_verified, verification_status, is_compliance_verified, is_available, current_lat, current_lng, location_updated_at, created_at)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)
                    ON CONFLICT (vehicle_number) DO NOTHING;
                """, "demo-vehicle-1", u["id"], "TN01AB1234", "TRUCK_14FT", 7, "seed", "seed", exp, "seed", exp, "seed", exp, "FX-88231045", "Fleetx", True, "VERIFIED", True, False, 13.0827, 80.2707, now_iso(), now_iso())
            else:
                await conn.execute("""
                    INSERT INTO users (id, name, phone, role, password_hash, verification_status, is_verified, disabled, created_at)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                """, u["id"], u["name"], u["phone"], u["role"], u["password_hash"], u["verification_status"], u["is_verified"], u["disabled"], u["created_at"])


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
    global db_pool
    for attempt in range(3):
        try:
            await ensure_tables()
            await seed()
            break
        except Exception as exc:
            if "InvalidCachedStatementError" in type(exc).__name__ or "cached statement plan is invalid" in str(exc):
                if attempt < 2:
                    if db_pool:
                        with suppress(Exception):
                            await db_pool.close()
                        db_pool = None
                    logger.warning("Resetting DB pool due to cached statement error, retrying...")
                    await asyncio.sleep(0.5)
                    continue
            raise exc

    app.state.expiry_task = asyncio.create_task(expiry_loop())
    try:
        await run_in_threadpool(init_storage)
    except Exception as exc:
        logger.error("storage init failed: %s", exc)


@app.on_event("shutdown")
async def shutdown():
    if hasattr(app.state, "expiry_task") and app.state.expiry_task:
        app.state.expiry_task.cancel()
        with suppress(asyncio.CancelledError):
            await app.state.expiry_task
    pool = await get_db()
    if pool:
        await pool.close()


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("server:app", host="0.0.0.0", port=8000, reload=True)