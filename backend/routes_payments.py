import hashlib
import hmac
import json
import os
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from core import USER_PROJ, current_user, db, get_settings, new_id, now_iso, require_roles

router = APIRouter(prefix="/api", tags=["payments"])


def rzp_keys() -> tuple[str, str]:
    kid, secret = os.environ.get("RAZORPAY_KEY_ID"), os.environ.get("RAZORPAY_KEY_SECRET")
    if not (kid and secret):
        raise HTTPException(503, "Payments are not configured yet. Please add Razorpay keys.")
    return kid, secret


class OrderIn(BaseModel):
    purpose: Literal["BOOKING_ADVANCE", "FULL_FREIGHT", "WALLET_TOPUP"]
    load_id: Optional[str] = None
    amount: Optional[float] = Field(default=None, ge=100, le=200000)


class VerifyIn(BaseModel):
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str


class PayoutIn(BaseModel):
    amount: float = Field(ge=100)


@router.get("/payments/razorpay/config")
async def rzp_config(user: dict = Depends(current_user)):
    kid = os.environ.get("RAZORPAY_KEY_ID") or ""
    return {"configured": bool(kid and os.environ.get("RAZORPAY_KEY_SECRET")), "key_id": kid or None, "mode": "live" if kid.startswith("rzp_live") else "test"}


@router.post("/payments/razorpay/order")
async def create_order(body: OrderIn, user: dict = Depends(require_roles("SHIPPER"))):
    kid, secret = rzp_keys()
    load = None
    if body.purpose == "WALLET_TOPUP":
        if not body.amount:
            raise HTTPException(400, "Enter an amount")
        amount = round(body.amount, 2)
    else:
        load = await db.loads.find_one({"id": body.load_id, "shipper_id": user["id"]}, {"_id": 0})
        if not load or load["status"] == "CANCELLED":
            raise HTTPException(404, "Load not found")
        due = round(float(load["quoted_price"]) - float(load.get("amount_paid", 0)), 2)
        if due <= 0:
            raise HTTPException(400, "This load is already fully paid")
        if body.purpose == "BOOKING_ADVANCE":
            if load.get("amount_paid", 0) > 0:
                raise HTTPException(400, "Advance already paid")
            amount = round(float(load["quoted_price"]) * (await get_settings())["advance_percent"] / 100, 2)
        else:
            amount = due
    import razorpay

    client = razorpay.Client(auth=(kid, secret))
    receipt = new_id()[:30]
    try:
        order = await run_in_threadpool(client.order.create, {"amount": int(round(amount * 100)), "currency": "INR", "receipt": receipt, "notes": {"purpose": body.purpose, "load_id": body.load_id or "", "user_id": user["id"]}})
    except Exception as exc:
        raise HTTPException(502, f"Razorpay error: {str(exc)[:120]}")
    await db.payments_ledger.insert_one({
        "id": new_id(), "load_id": body.load_id, "user_id": user["id"], "razorpay_order_id": order["id"], "razorpay_payment_id": None,
        "amount": amount, "transaction_type": "WALLET_TOPUP" if body.purpose == "WALLET_TOPUP" else "BOOKING_PAYMENT",
        "purpose": body.purpose, "direction": "CREDIT" if body.purpose == "WALLET_TOPUP" else "DEBIT", "status": "CREATED", "created_at": now_iso(),
        "note": "Wallet top-up" if body.purpose == "WALLET_TOPUP" else f"{'Advance' if body.purpose == 'BOOKING_ADVANCE' else 'Freight'} for TG{(body.load_id or '')[:6].upper()}",
    })
    return {"order_id": order["id"], "key_id": kid, "amount": amount, "amount_paise": order["amount"], "currency": "INR",
            "name": user["name"], "contact": user["phone"], "email": user.get("email"), "description": body.purpose.replace("_", " ").title()}


async def mark_paid(order_id: str, payment_id: str, source: str) -> dict:
    entry = await db.payments_ledger.find_one_and_update(
        {"razorpay_order_id": order_id, "status": {"$ne": "SUCCESS"}},
        {"$set": {"status": "SUCCESS", "razorpay_payment_id": payment_id, "paid_at": now_iso(), "confirmed_by": source}},
    )
    if entry:  # first confirmation only -> apply effects once
        if entry["transaction_type"] == "WALLET_TOPUP":
            await db.users.update_one({"id": entry["user_id"]}, {"$inc": {"wallet_balance": entry["amount"]}})
        elif entry.get("load_id"):
            load = await db.loads.find_one({"id": entry["load_id"]}, {"_id": 0})
            paid = round(float(load.get("amount_paid", 0)) + entry["amount"], 2)
            await db.loads.update_one({"id": entry["load_id"]}, {"$set": {"amount_paid": paid, "payment_status": "PAID" if paid >= float(load["quoted_price"]) - 0.5 else "PARTIAL"},
                                                                "$push": {"timeline": {"event": "PAYMENT", "at": now_iso(), "amount": entry["amount"]}}})
    return await db.payments_ledger.find_one({"razorpay_order_id": order_id}, {"_id": 0})


@router.post("/payments/razorpay/verify")
async def verify(body: VerifyIn):
    _, secret = rzp_keys()
    entry = await db.payments_ledger.find_one({"razorpay_order_id": body.razorpay_order_id}, {"_id": 0})
    if not entry:
        raise HTTPException(404, "Order not found")
    expected = hmac.new(secret.encode(), f"{entry['razorpay_order_id']}|{body.razorpay_payment_id}".encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, body.razorpay_signature):
        await db.payments_ledger.update_one({"razorpay_order_id": body.razorpay_order_id, "status": {"$ne": "SUCCESS"}}, {"$set": {"status": "FAILED"}})
        raise HTTPException(400, "Payment signature verification failed")
    e = await mark_paid(body.razorpay_order_id, body.razorpay_payment_id, "CHECKOUT")
    return {"ok": True, "status": e["status"], "amount": e["amount"]}


@router.post("/payments/razorpay/webhook")
async def webhook(request: Request):
    secret = os.environ.get("RAZORPAY_WEBHOOK_SECRET")
    raw = await request.body()
    sig = request.headers.get("x-razorpay-signature") or ""
    if not secret or not hmac.compare_digest(hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest(), sig):
        raise HTTPException(400, "Invalid webhook signature")
    event = json.loads(raw)
    event_id = request.headers.get("x-razorpay-event-id") or event.get("id") or new_id()
    if await db.webhook_events.find_one({"event_id": event_id}, {"_id": 1}):
        return {"ok": True, "duplicate": True}
    await db.webhook_events.insert_one({"event_id": event_id, "event": event.get("event"), "at": now_iso()})
    payment = event.get("payload", {}).get("payment", {}).get("entity", {})
    oid = payment.get("order_id")
    if oid and event.get("event") in ("payment.captured", "order.paid"):
        await mark_paid(oid, payment.get("id"), "WEBHOOK")
    elif oid and event.get("event") == "payment.failed":
        await db.payments_ledger.update_one({"razorpay_order_id": oid, "status": {"$ne": "SUCCESS"}}, {"$set": {"status": "FAILED"}})
    return {"ok": True}


@router.get("/payments/razorpay/order/{order_id}/status")
async def order_status(order_id: str, user: dict = Depends(current_user)):
    e = await db.payments_ledger.find_one({"razorpay_order_id": order_id, "user_id": user["id"]}, {"_id": 0})
    if not e:
        raise HTTPException(404, "Order not found")
    return {"status": e["status"], "amount": e["amount"]}


@router.get("/payments/razorpay/checkout/{order_id}", response_class=HTMLResponse)
async def hosted_checkout(order_id: str):
    """Hosted page opened from the phone's browser (Expo Go cannot load the native Razorpay SDK)."""
    kid, _ = rzp_keys()
    e = await db.payments_ledger.find_one({"razorpay_order_id": order_id, "status": "CREATED"}, {"_id": 0})
    if not e:
        return HTMLResponse("<h3 style='font-family:system-ui;padding:24px'>This payment link is no longer active. Return to the TryGo app.</h3>")
    u = await db.users.find_one({"id": e["user_id"]}, USER_PROJ)
    opts = {"key": kid, "amount": int(round(e["amount"] * 100)), "currency": "INR", "name": "TryGo", "description": e.get("note", "TryGo payment"),
            "order_id": order_id, "prefill": {"name": u["name"], "contact": u["phone"]}, "theme": {"color": "#EA580C"}}
    return HTMLResponse(f"""<!doctype html><html><head><meta name=viewport content="width=device-width,initial-scale=1"><title>TryGo Payment</title>
<style>body{{font-family:system-ui;color:#0F172A;text-align:center;padding:32px 20px}}h1{{color:#EA580C}}button{{background:#EA580C;color:#fff;border:0;padding:16px 28px;border-radius:14px;font-size:18px;width:100%;max-width:360px}}#out{{margin-top:20px;font-size:17px}}</style></head>
<body><h1>TryGo</h1><p>{e.get('note', '')}</p><h2>₹{e['amount']:,.2f}</h2><button id=pay>Pay securely</button><div id=out></div>
<script src="https://checkout.razorpay.com/v1/checkout.js"></script><script>
const opts={json.dumps(opts)};const out=document.getElementById('out');
opts.handler=async function(r){{out.textContent='Verifying...';const res=await fetch('/api/payments/razorpay/verify',{{method:'POST',headers:{{'Content-Type':'application/json'}},body:JSON.stringify(r)}});
out.innerHTML=res.ok?'<b style="color:#16A34A">Payment successful.</b><br>Close this page to return to TryGo.':'<b style="color:#DC2626">Verification failed.</b>';document.getElementById('pay').style.display=res.ok?'none':'';}};
const rz=new Razorpay(opts);rz.on('payment.failed',()=>{{out.innerHTML='<b style="color:#DC2626">Payment failed.</b> Try again.'}});
document.getElementById('pay').onclick=()=>rz.open();rz.open();
</script></body></html>""")


@router.get("/wallet")
async def wallet(user: dict = Depends(current_user)):
    u = await db.users.find_one({"id": user["id"]}, {"_id": 0, "wallet_balance": 1})
    ledger = await db.payments_ledger.find({"user_id": user["id"], "status": {"$ne": "CREATED"}}, {"_id": 0}).sort("created_at", -1).limit(100).to_list(100)
    return {"balance": round(u.get("wallet_balance", 0), 2), "ledger": ledger}


@router.post("/wallet/payout")
async def request_payout(body: PayoutIn, user: dict = Depends(require_roles("DRIVER"))):
    res = await db.users.update_one({"id": user["id"], "wallet_balance": {"$gte": body.amount}}, {"$inc": {"wallet_balance": -body.amount}})
    if not res.modified_count:
        raise HTTPException(400, "Insufficient wallet balance")
    await db.payments_ledger.insert_one({"id": new_id(), "load_id": None, "user_id": user["id"], "razorpay_order_id": None, "razorpay_payment_id": None,
                                         "amount": body.amount, "transaction_type": "PAYOUT_SETTLEMENT", "direction": "DEBIT", "status": "REQUESTED",
                                         "note": "Bank settlement request", "created_at": now_iso()})
    return await wallet(user)


@router.get("/admin/ledger")
async def admin_ledger(admin: dict = Depends(require_roles("ADMIN"))):
    return await db.payments_ledger.find({"status": {"$ne": "CREATED"}}, {"_id": 0}).sort("created_at", -1).limit(200).to_list(200)


@router.post("/admin/payouts/{entry_id}/mark-paid")
async def mark_payout(entry_id: str, admin: dict = Depends(require_roles("ADMIN"))):
    res = await db.payments_ledger.update_one({"id": entry_id, "transaction_type": "PAYOUT_SETTLEMENT", "status": "REQUESTED"}, {"$set": {"status": "SUCCESS", "settled_at": now_iso()}})
    if not res.modified_count:
        raise HTTPException(404, "Payout request not found")
    return {"ok": True}
