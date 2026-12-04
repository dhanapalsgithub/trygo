import hashlib
import logging
import math
import os
import re
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import bcrypt
import jwt
import requests
from dotenv import load_dotenv
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from starlette.concurrency import run_in_threadpool
import asyncpg

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

log = logging.getLogger("trygo")

# Neon PostgreSQL Database Connection Pool (statement_cache_size=0 சேர்த்து கேச்சிங் பிழை தவிர்க்கப்பட்டுள்ளது)
DATABASE_URL = os.environ.get("DATABASE_URL")
db_pool = None

async def init_db():
    global db_pool
    if not db_pool and DATABASE_URL:
        db_pool = await asyncpg.create_pool(DATABASE_URL, statement_cache_size=0)

async def get_db():
    if not db_pool:
        await init_db()
    return db_pool

JWT_SECRET = os.environ["JWT_SECRET"]
JWT_ALG = "HS256"
JWT_DAYS = 7

ROLES = ("ADMIN", "SHIPPER", "DRIVER")
USER_PROJ = {}

# ரவுட்டர்களில் உள்ள பழைய 'db' இறக்குமதிப் பிழையைத் தவிர்க்க
class DummyDB:
    def __getattr__(self, name):
        raise HTTPException(500, f"Please update route to use async pool connection instead of direct db.{name}")

db = DummyDB()

# ---------------------------------------------------------------- utils
def now() -> datetime:
    return datetime.now(timezone.utc)


def now_iso() -> str:
    return now().isoformat()


def new_id() -> str:
    return str(uuid.uuid4())


def sha256(v: str) -> str:
    return hashlib.sha256(v.encode()).hexdigest()


def normalize_phone(raw: str) -> str:
    digits = re.sub(r"[^\d+]", "", raw or "")
    if digits.startswith("+"):
        if not re.fullmatch(r"\+[1-9]\d{7,14}", digits):
            raise HTTPException(400, "Enter a valid mobile number")
        return digits
    digits = digits.lstrip("0")
    if len(digits) == 10:
        return "+91" + digits
    if len(digits) == 12 and digits.startswith("91"):
        return "+" + digits
    raise HTTPException(400, "Enter a valid 10-digit mobile number")


def parse_date(value: str | None, field: str) -> str | None:
    if not value:
        return None
    try:
        return datetime.strptime(value.strip(), "%Y-%m-%d").date().isoformat()
    except ValueError:
        raise HTTPException(400, f"{field}: use date format YYYY-MM-DD")


def today_iso() -> str:
    return now().date().isoformat()


# ---------------------------------------------------------------- auth
def hash_password(p: str) -> str:
    return bcrypt.hashpw(p.encode(), bcrypt.gensalt()).decode()


def verify_password(p: str, h: str) -> bool:
    try:
        return bcrypt.checkpw(p.encode(), h.encode())
    except Exception:
        return False


def make_token(user: dict) -> str:
    return jwt.encode(
        {"sub": user["id"], "role": user["role"], "iat": now(), "exp": now() + timedelta(days=JWT_DAYS)},
        JWT_SECRET,
        algorithm=JWT_ALG,
    )


bearer = HTTPBearer(auto_error=False)


async def current_user(request: Request, creds: HTTPAuthorizationCredentials | None = Depends(bearer)) -> dict:
    token = creds.credentials if creds else request.query_params.get("token")
    if not token:
        raise HTTPException(401, "Not authenticated")
    try:
        claims = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALG], options={"require": ["sub", "exp"]})
    except jwt.PyJWTError:
        raise HTTPException(401, "Session expired, please log in again")
    
    pool = await get_db()
    async with pool.acquire() as connection:
        user_record = await connection.fetchrow(
            "SELECT id, role, phone, disabled FROM users WHERE id = $1", claims["sub"]
        )
    
    if not user_record or user_record["disabled"]:
        raise HTTPException(401, "Account not found")
    return dict(user_record)


def require_roles(*roles: str):
    async def dep(user: dict = Depends(current_user)) -> dict:
        if user["role"] not in roles:
            raise HTTPException(403, "You don't have access to this")
        return user

    return dep


# ---------------------------------------------------------------- settings
DEFAULT_SETTINGS = {
    "id": "global",
    "is_automated_marketplace": False,
    "default_commission_percent": 10.0,
    "advance_percent": 20.0,
    "razorpay_mode": "test",
    "sms_gateway_active": True,
    "admin_alert_phone": os.environ.get("ADMIN_PHONE"),
}


async def get_settings() -> dict:
    pool = await get_db()
    async with pool.acquire() as connection:
        s = await connection.fetchrow("SELECT * FROM platform_settings WHERE id = 'global'")
    return {**DEFAULT_SETTINGS, **(dict(s) if s else {})}


# ---------------------------------------------------------------- fare engine
DEFAULT_FARE_RULES = [
    {"vehicle_type": "MINI_TRUCK", "label": "Mini Truck (Tata Ace · 1T)", "capacity_tons": 1, "base_fare": 500, "per_km_rate": 18, "min_fare_cap": 800, "max_fare_cap": 25000, "waiting_charge_per_hour": 150},
    {"vehicle_type": "LCV", "label": "Pickup / LCV (2.5T)", "capacity_tons": 2.5, "base_fare": 800, "per_km_rate": 24, "min_fare_cap": 1200, "max_fare_cap": 40000, "waiting_charge_per_hour": 200},
    {"vehicle_type": "TRUCK_14FT", "label": "Eicher 14ft (7T)", "capacity_tons": 7, "base_fare": 1500, "per_km_rate": 35, "min_fare_cap": 2500, "max_fare_cap": 70000, "waiting_charge_per_hour": 300},
    {"vehicle_type": "TRUCK_10W", "label": "10-Wheeler (16T)", "capacity_tons": 16, "base_fare": 3000, "per_km_rate": 52, "min_fare_cap": 5000, "max_fare_cap": 120000, "waiting_charge_per_hour": 450},
    {"vehicle_type": "TRAILER", "label": "Trailer (25T+)", "capacity_tons": 25, "base_fare": 5000, "per_km_rate": 75, "min_fare_cap": 8000, "max_fare_cap": 200000, "waiting_charge_per_hour": 600},
]
VEHICLE_TYPES = [r["vehicle_type"] for r in DEFAULT_FARE_RULES]


async def get_fare_rule(vehicle_type: str) -> dict:
    pool = await get_db()
    async with pool.acquire() as connection:
        rule = await connection.fetchrow("SELECT * FROM fare_rules WHERE vehicle_type = $1", vehicle_type)
    if not rule:
        raise HTTPException(400, "Unknown vehicle type")
    return dict(rule)


def compute_fare(rule: dict, km: float) -> dict:
    raw = rule["base_fare"] + rule["per_km_rate"] * km
    fare = min(max(raw, rule["min_fare_cap"]), rule["max_fare_cap"])
    return {
        "base_fare": rule["base_fare"],
        "per_km_rate": rule["per_km_rate"],
        "distance_km": km,
        "raw_fare": round(raw),
        "fare": round(fare),
        "capped": raw != fare,
        "waiting_charge_per_hour": rule.get("waiting_charge_per_hour", 0),
    }


# ---------------------------------------------------------------- geo
CITIES = [
    ("Chennai", 13.0827, 80.2707), ("Coimbatore", 11.0168, 76.9558), ("Madurai", 9.9252, 78.1198),
    ("Tiruchirappalli", 10.7905, 78.7047), ("Salem", 11.6643, 78.1460), ("Tirunelveli", 8.7139, 77.7567),
    ("Erode", 11.3410, 77.7172), ("Tiruppur", 11.1085, 77.3411), ("Vellore", 12.9165, 79.1325),
    ("Thoothukudi", 8.7642, 78.1348), ("Thanjavur", 10.7870, 79.1378), ("Dindigul", 10.3673, 77.9803),
    ("Hosur", 12.7409, 77.8253), ("Kanchipuram", 12.8342, 79.7036), ("Karur", 10.9601, 78.0766),
    ("Nagercoil", 8.1833, 77.4119), ("Cuddalore", 11.7480, 79.7714), ("Kumbakonam", 10.9617, 79.3881),
    ("Namakkal", 11.2189, 78.1674), ("Krishnagiri", 12.5266, 78.2150), ("Sivakasi", 9.4533, 77.8024),
    ("Pollachi", 10.6609, 77.0048), ("Ooty", 11.4102, 76.6950), ("Ramanathapuram", 9.3639, 78.8395),
    ("Puducherry", 11.9416, 79.8083), ("Bengaluru", 12.9716, 77.5946), ("Kochi", 9.9312, 76.2673),
    ("Hyderabad", 17.3850, 78.4867), ("Mumbai", 19.0760, 72.8777), ("Delhi", 28.7041, 77.1025),
]
CITY_MAP = {c[0].lower(): {"name": c[0], "lat": c[1], "lng": c[2]} for c in CITIES}


def city(name: str) -> dict:
    c = CITY_MAP.get((name or "").strip().lower())
    if not c:
        raise HTTPException(400, f"Unknown city: {name}")
    return c


def road_distance_km(lat1, lng1, lat2, lng2) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    straight = 2 * r * math.asin(math.sqrt(a))
    return round(max(straight * 1.3, 5.0), 1)


def travel_hours(km: float) -> float:
    return round(km / 40.0, 1)


# ---------------------------------------------------------------- SMS & Storage
def twilio_configured() -> bool:
    return all(os.environ.get(k) for k in ("TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_PHONE_NUMBER"))


async def send_sms(phone: str, body: str, kind: str = "ALERT", log_body: str | None = None) -> str:
    settings = await get_settings()
    status, error = "LOGGED", None
    if phone and twilio_configured() and settings.get("sms_gateway_active", True):
        try:
            from twilio.rest import Client
            def _send():
                c = Client(os.environ["TWILIO_ACCOUNT_SID"], os.environ["TWILIO_AUTH_TOKEN"])
                return c.messages.create(to=phone, from_=os.environ["TWILIO_PHONE_NUMBER"], body=body).sid
            await run_in_threadpool(_send)
            status = "SENT"
        except Exception as exc:
            status, error = "FAILED", str(exc)[:300]
            log.warning("SMS to %s failed: %s", phone, error)
    
    pool = await get_db()
    async with pool.acquire() as connection:
        await connection.execute(
            "INSERT INTO sms_logs (id, recipient_phone, message_body, kind, status, error, sent_at) VALUES ($1, $2, $3, $4, $5, $6, $7)",
            new_id(), phone, log_body or body, kind, status, error, now_iso()
        )
    return status


async def notify(user_id: str, title: str, body: str, load_id: str | None = None):
    pool = await get_db()
    async with pool.acquire() as connection:
        await connection.execute(
            "INSERT INTO notifications (id, user_id, title, body, load_id, read, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)",
            new_id(), user_id, title, body, load_id, False, now_iso()
        )


async def admin_phones() -> list[str]:
    s = await get_settings()
    phones = {s.get("admin_alert_phone")}
    pool = await get_db()
    async with pool.acquire() as connection:
        rows = await connection.fetch("SELECT phone FROM users WHERE role = 'ADMIN'")
    for r in rows:
        if r["phone"]:
            phones.add(r["phone"])
    return [p for p in phones if p]


# ---------------------------------------------------------------- object storage
STORAGE_BASE = (os.environ.get("INTEGRATION_PROXY_URL") or "").strip() or "https://integrations.emergentagent.com"
STORAGE_URL = STORAGE_BASE.rstrip("/") + "/objstore/api/v1/storage"
STORAGE_APP = os.environ.get("STORAGE_APP_NAME", "trygo")
_storage_key: str | None = None


def init_storage() -> str:
    global _storage_key
    if _storage_key:
        return _storage_key
    resp = requests.post(f"{STORAGE_URL}/init", json={"emergent_key": os.environ.get("EMERGENT_LLM_KEY")}, timeout=30)
    resp.raise_for_status()
    _storage_key = resp.json()["storage_key"]
    return _storage_key


def put_object(path: str, data: bytes, content_type: str) -> dict:
    global _storage_key
    for attempt in range(2):
        key = init_storage()
        resp = requests.put(f"{STORAGE_URL}/objects/{path}", headers={"X-Storage-Key": key, "Content-Type": content_type}, data=data, timeout=120)
        if resp.status_code == 503 and attempt == 0:
            _storage_key = None
            continue
        resp.raise_for_status()
        return resp.json()
    raise HTTPException(503, "Storage unavailable")


def get_object(path: str) -> tuple[bytes, str]:
    key = init_storage()
    resp = requests.get(f"{STORAGE_URL}/objects/{path}", headers={"X-Storage-Key": key}, timeout=60)
    resp.raise_for_status()
    return resp.content, resp.headers.get("Content-Type", "application/octet-stream")