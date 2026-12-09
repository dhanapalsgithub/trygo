import json
import random
from datetime import timedelta
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from core import (
    current_user,
    get_db,
    hash_password,
    make_token,
    new_id,
    normalize_phone,
    now,
    now_iso,
    send_sms,
    sha256,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])

Purpose = Literal["REGISTER", "RESET"]


class SendOtpIn(BaseModel):
    phone: str
    purpose: Purpose = "REGISTER"


class VerifyOtpIn(BaseModel):
    phone: str
    code: str = Field(min_length=4, max_length=8)
    purpose: Purpose = "REGISTER"


class RegisterIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    phone: str
    password: str = Field(min_length=6, max_length=128)
    role: Literal["SHIPPER", "DRIVER"]
    preferred_language: Literal["en", "ta"] = "en"
    email: Optional[str] = None
    verification_id: str


class LoginIn(BaseModel):
    phone: str
    password: str


class ResetIn(BaseModel):
    phone: str
    verification_id: str
    new_password: str = Field(min_length=6, max_length=128)


class ProfileIn(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=80)
    email: Optional[str] = None
    preferred_language: Optional[Literal["en", "ta"]] = None


def new_user_doc(
    name: str,
    phone: str,
    role: str,
    password: str,
    lang: str = "en",
    email: str | None = None,
) -> dict:
    driver = role == "DRIVER"
    return {
        "id": new_id(),
        "name": name.strip(),
        "phone": phone,
        "email": email,
        "password_hash": hash_password(password),
        "role": role,
        "preferred_language": lang,
        "license_number": None,
        "license_doc_url": None,
        "license_expiry": None,
        "verification_status": "NOT_SUBMITTED" if driver else "VERIFIED",
        "rejection_reason": None,
        "is_verified": not driver,
        "phone_verified": True,
        "wallet_balance": 0.0,
        "is_online": False,
        "disabled": False,
        "created_at": now_iso(),
    }


def _row_to_user(row) -> dict:
    d = dict(row)
    d.pop("password_hash", None)
    return d


@router.post("/send-otp")
async def send_otp(body: SendOtpIn):
    phone = normalize_phone(body.phone)
    pool = await get_db()
    async with pool.acquire() as conn:
        exists = await conn.fetchrow("SELECT id FROM users WHERE phone = $1", phone)
        if body.purpose == "REGISTER" and exists:
            raise HTTPException(409, "This number is already registered. Please log in.")
        if body.purpose == "RESET" and not exists:
            raise HTTPException(404, "No account found for this number")

        since = (now() - timedelta(minutes=15)).isoformat()
        count = await conn.fetchval(
            "SELECT COUNT(*) FROM otp_codes WHERE phone = $1 AND created_at >= $2",
            phone,
            since,
        )
        if (count or 0) >= 5:
            raise HTTPException(429, "Too many OTP requests. Try again in 15 minutes.")

        code = f"{random.SystemRandom().randint(0, 999999):06d}"
        await conn.execute(
            """
            INSERT INTO otp_codes (id, phone, purpose, code_hash, attempts, used, created_at, expires_at)
            VALUES ($1, $2, $3, $4, 0, FALSE, $5, $6)
            """,
            new_id(),
            phone,
            body.purpose,
            sha256(code),
            now_iso(),
            (now() + timedelta(minutes=10)).isoformat(),
        )

    msg = "{} is your TryGo verification code. Valid for 10 minutes. Do not share it."
    status = await send_sms(phone, msg.format(code), kind="OTP", log_body=msg.format("******"))
    resp = {"sent": status == "SENT", "phone": phone}
    if status != "SENT":
        resp["demo_otp"] = code
    return resp


@router.post("/verify-otp")
async def verify_otp(body: VerifyOtpIn):
    phone = normalize_phone(body.phone)
    pool = await get_db()
    async with pool.acquire() as conn:
        otp = await conn.fetchrow(
            """
            SELECT * FROM otp_codes
            WHERE phone = $1 AND purpose = $2 AND used = FALSE AND expires_at >= $3
            ORDER BY created_at DESC
            LIMIT 1
            """,
            phone,
            body.purpose,
            now_iso(),
        )
        if not otp:
            raise HTTPException(400, "OTP expired. Please request a new one.")
        if (otp["attempts"] or 0) >= 5:
            raise HTTPException(429, "Too many wrong attempts. Request a new OTP.")
        if otp["code_hash"] != sha256(body.code.strip()):
            await conn.execute(
                "UPDATE otp_codes SET attempts = COALESCE(attempts, 0) + 1 WHERE id = $1",
                otp["id"],
            )
            raise HTTPException(400, "Incorrect OTP")

        await conn.execute("UPDATE otp_codes SET used = TRUE WHERE id = $1", otp["id"])
        vid = new_id()
        await conn.execute(
            """
            INSERT INTO phone_verifications (id, phone, purpose, used, expires_at)
            VALUES ($1, $2, $3, FALSE, $4)
            """,
            vid,
            phone,
            body.purpose,
            (now() + timedelta(minutes=20)).isoformat(),
        )
    return {"verification_id": vid}


async def consume_verification(conn, vid: str, phone: str, purpose: str):
    row = await conn.fetchrow(
        """
        UPDATE phone_verifications
        SET used = TRUE
        WHERE id = $1 AND phone = $2 AND purpose = $3 AND used = FALSE AND expires_at >= $4
        RETURNING id
        """,
        vid,
        phone,
        purpose,
        now_iso(),
    )
    if not row:
        raise HTTPException(400, "Phone verification expired. Please verify OTP again.")


@router.post("/register", status_code=201)
async def register(body: RegisterIn):
    phone = normalize_phone(body.phone)
    pool = await get_db()
    async with pool.acquire() as conn:
        existing = await conn.fetchrow("SELECT id FROM users WHERE phone = $1", phone)
        if existing:
            raise HTTPException(409, "This number is already registered. Please log in.")

        await consume_verification(conn, body.verification_id, phone, "REGISTER")
        doc = new_user_doc(body.name, phone, body.role, body.password, body.preferred_language, body.email)
        await conn.execute(
            """
            INSERT INTO users (
                id, name, phone, role, password_hash, verification_status, is_verified, disabled,
                license_number, license_expiry, created_at
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
            """,
            doc["id"],
            doc["name"],
            doc["phone"],
            doc["role"],
            doc["password_hash"],
            doc["verification_status"],
            doc["is_verified"],
            doc["disabled"],
            doc["license_number"],
            doc["license_expiry"],
            doc["created_at"],
        )
        row = await conn.fetchrow("SELECT * FROM users WHERE id = $1", doc["id"])

    user = _row_to_user(row)
    return {"token": make_token(user), "user": user}


@router.post("/login")
async def login(body: LoginIn):
    phone = normalize_phone(body.phone)
    pool = await get_db()
    async with pool.acquire() as conn:
        att = await conn.fetchrow("SELECT fail_count, locked_until FROM login_attempts WHERE phone = $1", phone)
        if att and att["locked_until"] and att["locked_until"] > now_iso():
            raise HTTPException(429, "Too many failed attempts. Try again in 15 minutes.")

        user_row = await conn.fetchrow("SELECT * FROM users WHERE phone = $1", phone)
        password_hash = user_row["password_hash"] if user_row else None

        if not user_row or user_row["disabled"] or not password_hash or not verify_password(body.password, password_hash):
            count = (att["fail_count"] or 0) + 1 if att else 1
            if count >= 5:
                locked_until = (now() + timedelta(minutes=15)).isoformat()
                await conn.execute(
                    """
                    INSERT INTO login_attempts (phone, fail_count, locked_until)
                    VALUES ($1, 0, $2)
                    ON CONFLICT (phone) DO UPDATE SET fail_count = 0, locked_until = EXCLUDED.locked_until
                    """,
                    phone,
                    locked_until,
                )
            else:
                await conn.execute(
                    """
                    INSERT INTO login_attempts (phone, fail_count, locked_until)
                    VALUES ($1, $2, NULL)
                    ON CONFLICT (phone) DO UPDATE SET fail_count = EXCLUDED.fail_count, locked_until = NULL
                    """,
                    phone,
                    count,
                )
            raise HTTPException(401, "Invalid phone number or password")

        await conn.execute("DELETE FROM login_attempts WHERE phone = $1", phone)

    user = _row_to_user(user_row)
    return {"token": make_token(user), "user": user}


@router.post("/reset-password")
async def reset_password(body: ResetIn):
    phone = normalize_phone(body.phone)
    pool = await get_db()
    async with pool.acquire() as conn:
        await consume_verification(conn, body.verification_id, phone, "RESET")
        await conn.execute(
            "UPDATE users SET password_hash = $1 WHERE phone = $2",
            hash_password(body.new_password),
            phone,
        )
        await conn.execute("DELETE FROM login_attempts WHERE phone = $1", phone)
    return {"ok": True}


@router.get("/me")
async def me(user: dict = Depends(current_user)):
    pool = await get_db()
    async with pool.acquire() as conn:
        row = await conn.fetchrow("SELECT * FROM users WHERE id = $1", user["id"])
    if not row:
        raise HTTPException(404, "User not found")
    return _row_to_user(row)


@router.patch("/me")
async def update_me(body: ProfileIn, user: dict = Depends(current_user)):
    data = body.model_dump(exclude_none=True)
    pool = await get_db()
    async with pool.acquire() as conn:
        if data:
            allowed = {k: v for k, v in data.items() if k in ("name", "email", "preferred_language")}
            if allowed:
                sets = ", ".join(f"{col} = ${idx + 2}" for idx, col in enumerate(allowed.keys()))
                await conn.execute(f"UPDATE users SET {sets} WHERE id = $1", user["id"], *allowed.values())
        row = await conn.fetchrow("SELECT * FROM users WHERE id = $1", user["id"])
    return _row_to_user(row)


@router.get("/notifications")
async def notifications(user: dict = Depends(current_user)):
    pool = await get_db()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            "SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30",
            user["id"],
        )
    return [dict(r) for r in rows]