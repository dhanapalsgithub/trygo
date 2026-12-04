import random
from datetime import timedelta
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from core import (USER_PROJ, current_user, db, hash_password, make_token, new_id, normalize_phone, now, now_iso,
                  send_sms, sha256, verify_password)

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


def new_user_doc(name: str, phone: str, role: str, password: str, lang: str = "en", email: str | None = None) -> dict:
    driver = role == "DRIVER"
    return {
        "id": new_id(), "name": name.strip(), "phone": phone, "email": email, "password_hash": hash_password(password),
        "role": role, "preferred_language": lang, "license_number": None, "license_doc_url": None,
        "license_expiry": None, "verification_status": "NOT_SUBMITTED" if driver else "VERIFIED",
        "rejection_reason": None, "is_verified": not driver, "phone_verified": True, "wallet_balance": 0.0,
        "is_online": False, "disabled": False, "created_at": now_iso(),
    }


@router.post("/send-otp")
async def send_otp(body: SendOtpIn):
    phone = normalize_phone(body.phone)
    exists = await db.users.find_one({"phone": phone}, {"_id": 1})
    if body.purpose == "REGISTER" and exists:
        raise HTTPException(409, "This number is already registered. Please log in.")
    if body.purpose == "RESET" and not exists:
        raise HTTPException(404, "No account found for this number")
    since = (now() - timedelta(minutes=15)).isoformat()
    if await db.otp_codes.count_documents({"phone": phone, "created_at": {"$gte": since}}) >= 5:
        raise HTTPException(429, "Too many OTP requests. Try again in 15 minutes.")
    code = f"{random.SystemRandom().randint(0, 999999):06d}"
    await db.otp_codes.insert_one({
        "id": new_id(), "phone": phone, "purpose": body.purpose, "code_hash": sha256(code), "attempts": 0,
        "used": False, "created_at": now_iso(), "expires_at": (now() + timedelta(minutes=10)).isoformat(),
    })
    msg = "{} is your TryGo verification code. Valid for 10 minutes. Do not share it."
    status = await send_sms(phone, msg.format(code), kind="OTP", log_body=msg.format("******"))
    resp = {"sent": status == "SENT", "phone": phone}
    if status != "SENT":
        resp["demo_otp"] = code
    return resp


@router.post("/verify-otp")
async def verify_otp(body: VerifyOtpIn):
    phone = normalize_phone(body.phone)
    otp = await db.otp_codes.find_one(
        {"phone": phone, "purpose": body.purpose, "used": False, "expires_at": {"$gte": now_iso()}},
        sort=[("created_at", -1)],
    )
    if not otp:
        raise HTTPException(400, "OTP expired. Please request a new one.")
    if otp["attempts"] >= 5:
        raise HTTPException(429, "Too many wrong attempts. Request a new OTP.")
    if otp["code_hash"] != sha256(body.code.strip()):
        await db.otp_codes.update_one({"id": otp["id"]}, {"$inc": {"attempts": 1}})
        raise HTTPException(400, "Incorrect OTP")
    await db.otp_codes.update_one({"id": otp["id"]}, {"$set": {"used": True}})
    vid = new_id()
    await db.phone_verifications.insert_one({
        "id": vid, "phone": phone, "purpose": body.purpose, "used": False,
        "expires_at": (now() + timedelta(minutes=20)).isoformat(),
    })
    return {"verification_id": vid}


async def consume_verification(vid: str, phone: str, purpose: str):
    v = await db.phone_verifications.find_one_and_update(
        {"id": vid, "phone": phone, "purpose": purpose, "used": False, "expires_at": {"$gte": now_iso()}},
        {"$set": {"used": True}},
    )
    if not v:
        raise HTTPException(400, "Phone verification expired. Please verify OTP again.")


@router.post("/register", status_code=201)
async def register(body: RegisterIn):
    phone = normalize_phone(body.phone)
    if await db.users.find_one({"phone": phone}, {"_id": 1}):
        raise HTTPException(409, "This number is already registered. Please log in.")
    await consume_verification(body.verification_id, phone, "REGISTER")
    doc = new_user_doc(body.name, phone, body.role, body.password, body.preferred_language, body.email)
    await db.users.insert_one(doc)
    user = await db.users.find_one({"id": doc["id"]}, USER_PROJ)
    return {"token": make_token(user), "user": user}


@router.post("/login")
async def login(body: LoginIn):
    phone = normalize_phone(body.phone)
    att = await db.login_attempts.find_one({"phone": phone}) or {}
    if att.get("locked_until") and att["locked_until"] > now_iso():
        raise HTTPException(429, "Too many failed attempts. Try again in 15 minutes.")
    user = await db.users.find_one({"phone": phone})
    if not user or user.get("disabled") or not verify_password(body.password, user["password_hash"]):
        count = att.get("count", 0) + 1
        update = {"count": count}
        if count >= 5:
            update = {"count": 0, "locked_until": (now() + timedelta(minutes=15)).isoformat()}
        await db.login_attempts.update_one({"phone": phone}, {"$set": update}, upsert=True)
        raise HTTPException(401, "Invalid phone number or password")
    await db.login_attempts.delete_one({"phone": phone})
    user.pop("_id", None)
    user.pop("password_hash", None)
    return {"token": make_token(user), "user": user}


@router.post("/reset-password")
async def reset_password(body: ResetIn):
    phone = normalize_phone(body.phone)
    await consume_verification(body.verification_id, phone, "RESET")
    await db.users.update_one({"phone": phone}, {"$set": {"password_hash": hash_password(body.new_password)}})
    await db.login_attempts.delete_one({"phone": phone})
    return {"ok": True}


@router.get("/me")
async def me(user: dict = Depends(current_user)):
    return user


@router.patch("/me")
async def update_me(body: ProfileIn, user: dict = Depends(current_user)):
    data = body.model_dump(exclude_none=True)
    if data:
        await db.users.update_one({"id": user["id"]}, {"$set": data})
    return await db.users.find_one({"id": user["id"]}, USER_PROJ)


@router.get("/notifications")
async def notifications(user: dict = Depends(current_user)):
    return await db.notifications.find({"user_id": user["id"]}, {"_id": 0}).sort("created_at", -1).limit(30).to_list(30)
