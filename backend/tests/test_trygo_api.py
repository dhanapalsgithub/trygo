# TryGo backend regression: auth, loads, dispatch, trip flow, marketplace, compliance, SOS, fares, payments
import base64
import os
import random
from datetime import date, timedelta

import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL").rstrip("/") + "/api"
ADMIN = ("9000000001", "Admin@123")
SHIPPER = ("9000000002", "Shipper@123")
DRIVER = ("9000000003", "Driver@123")
FUTURE = (date.today() + timedelta(days=365)).isoformat()
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")

CREATED = {"loads": [], "users": [], "vehicles": [], "payout": 0.0, "sos": []}


def rand_phone():
    return "7" + "".join(random.choice("0123456789") for _ in range(9))


def login(phone, pw):
    r = requests.post(f"{BASE_URL}/auth/login", json={"phone": phone, "password": pw})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}, r.json()["user"]


@pytest.fixture(scope="session")
def admin():
    return login(*ADMIN)[0]


@pytest.fixture(scope="session")
def shipper():
    return login(*SHIPPER)[0]


@pytest.fixture(scope="session")
def driver():
    return login(*DRIVER)


@pytest.fixture(scope="session", autouse=True)
def cleanup():
    yield
    # restore platform to manual + cleanup only data created by this run (by id)
    try:
        h = login(*ADMIN)[0]
        requests.put(f"{BASE_URL}/admin/settings", json={"is_automated_marketplace": False}, headers=h)
    except Exception:
        pass
    env = dict(l.strip().split("=", 1) for l in open("/app/backend/.env") if "=" in l)
    db = MongoClient(env["MONGO_URL"].strip('"'))[env["DB_NAME"].strip('"')]
    ids = CREATED["loads"]
    if ids:
        db.loads.delete_many({"id": {"$in": ids}})
        db.payments_ledger.delete_many({"load_id": {"$in": ids}})
        db.sos_alerts.delete_many({"load_id": {"$in": ids}})
        db.notifications.delete_many({"load_id": {"$in": ids}})
    if CREATED["payout"]:
        db.users.update_one({"phone": "+91" + DRIVER[0]}, {"$inc": {"wallet_balance": -CREATED["payout"]}})
    if CREATED["users"]:
        db.users.delete_many({"id": {"$in": CREATED["users"]}})
    if CREATED["vehicles"]:
        db.vehicles.delete_many({"id": {"$in": CREATED["vehicles"]}})
    if CREATED.get("files"):
        db.files.delete_many({"path": {"$in": CREATED["files"]}})


def register(role):
    phone = rand_phone()
    r = requests.post(f"{BASE_URL}/auth/send-otp", json={"phone": phone, "purpose": "REGISTER"})
    assert r.status_code == 200, r.text
    otp = r.json().get("demo_otp")
    assert otp and len(otp) == 6
    r = requests.post(f"{BASE_URL}/auth/verify-otp", json={"phone": phone, "code": otp, "purpose": "REGISTER"})
    assert r.status_code == 200, r.text
    vid = r.json()["verification_id"]
    r = requests.post(f"{BASE_URL}/auth/register", json={"name": f"TEST_{role}", "phone": phone, "password": "Test@123", "role": role, "verification_id": vid})
    assert r.status_code == 201, r.text
    u = r.json()["user"]
    CREATED["users"].append(u["id"])
    assert u["role"] == role and "password_hash" not in u and "_id" not in u
    return phone, {"Authorization": f"Bearer {r.json()['token']}"}, u


def make_load(shipper, vehicle_type="TRUCK_14FT"):
    body = {"pickup_city": "Chennai", "drop_city": "Coimbatore", "vehicle_type": vehicle_type, "pickup_address": "TEST_ Guindy",
            "drop_address": "TEST_ Peelamedu", "material_type": "TEST_Cement", "weight": 5, "scheduled_at": FUTURE + "T10:00:00"}
    r = requests.post(f"{BASE_URL}/loads", json=body, headers=shipper)
    assert r.status_code == 201, r.text
    CREATED["loads"].append(r.json()["id"])
    return r.json()


# ---------- Auth
class TestAuth:
    def test_register_shipper_and_driver_and_me(self):
        for role in ("SHIPPER", "DRIVER"):
            phone, h, u = register(role)
            r = requests.get(f"{BASE_URL}/auth/me", headers=h)
            assert r.status_code == 200 and r.json()["id"] == u["id"]
            r = requests.patch(f"{BASE_URL}/auth/me", json={"name": "TEST_Renamed", "preferred_language": "ta"}, headers=h)
            assert r.status_code == 200 and r.json()["name"] == "TEST_Renamed" and r.json()["preferred_language"] == "ta"
            if role == "DRIVER":
                assert u["verification_status"] == "NOT_SUBMITTED"

    def test_duplicate_register_otp_409(self):
        r = requests.post(f"{BASE_URL}/auth/send-otp", json={"phone": SHIPPER[0], "purpose": "REGISTER"})
        assert r.status_code == 409

    def test_wrong_otp(self):
        phone = rand_phone()
        requests.post(f"{BASE_URL}/auth/send-otp", json={"phone": phone})
        r = requests.post(f"{BASE_URL}/auth/verify-otp", json={"phone": phone, "code": "000000"})
        assert r.status_code == 400

    def test_login_lockout_and_reset(self):
        phone, _, _ = register("SHIPPER")
        for _ in range(5):
            r = requests.post(f"{BASE_URL}/auth/login", json={"phone": phone, "password": "bad-pass"})
            assert r.status_code == 401
        r = requests.post(f"{BASE_URL}/auth/login", json={"phone": phone, "password": "Test@123"})
        assert r.status_code == 429
        r = requests.post(f"{BASE_URL}/auth/send-otp", json={"phone": phone, "purpose": "RESET"})
        otp = r.json()["demo_otp"]
        vid = requests.post(f"{BASE_URL}/auth/verify-otp", json={"phone": phone, "code": otp, "purpose": "RESET"}).json()["verification_id"]
        r = requests.post(f"{BASE_URL}/auth/reset-password", json={"phone": phone, "verification_id": vid, "new_password": "New@1234"})
        assert r.status_code == 200
        r = requests.post(f"{BASE_URL}/auth/login", json={"phone": phone, "password": "New@1234"})
        assert r.status_code == 200

    def test_me_unauth(self):
        assert requests.get(f"{BASE_URL}/auth/me").status_code in (401, 403)


# ---------- Loads + manual dispatch + trip flow
class TestManualFlow:
    def test_quote(self, shipper):
        r = requests.post(f"{BASE_URL}/loads/quote", json={"pickup_city": "Chennai", "drop_city": "Madurai", "vehicle_type": "TRUCK_14FT"}, headers=shipper)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["distance_km"] > 300 and d["fare"] > 0

    def test_full_manual_trip(self, admin, shipper, driver):
        dh, du = driver
        requests.put(f"{BASE_URL}/admin/settings", json={"is_automated_marketplace": False}, headers=admin)
        load = make_load(shipper)
        assert load["status"] == "PENDING_ADMIN"
        lid = load["id"]
        # scopes
        assert any(x["id"] == lid for x in requests.get(f"{BASE_URL}/loads?scope=active", headers=shipper).json())
        assert any(x["id"] == lid for x in requests.get(f"{BASE_URL}/loads?scope=pending", headers=admin).json())
        # manual mode: book forbidden
        assert requests.post(f"{BASE_URL}/loads/{lid}/book", headers=dh).status_code == 403
        # other shipper can't view
        _, other, _ = register("SHIPPER")
        assert requests.get(f"{BASE_URL}/loads/{lid}", headers=other).status_code == 403
        # eligible drivers
        r = requests.get(f"{BASE_URL}/admin/eligible-drivers", params={"load_id": lid}, headers=admin)
        assert r.status_code == 200, r.text
        r = requests.post(f"{BASE_URL}/admin/loads/{lid}/assign", json={"driver_id": du["id"], "vehicle_id": "demo-vehicle-1"}, headers=admin)
        assert r.status_code == 200, r.text
        assert r.json()["status"] == "ASSIGNED"
        logs = requests.get(f"{BASE_URL}/admin/sms-logs", headers=admin).json()
        assert any("DISPATCH" == x.get("kind") for x in (logs if isinstance(logs, list) else logs.get("items", [])))
        assert any(x["id"] == lid for x in requests.get(f"{BASE_URL}/loads?scope=active", headers=dh).json())
        # out-of-order stage
        assert requests.post(f"{BASE_URL}/loads/{lid}/stage", json={"stage": "LOADED"}, headers=dh).status_code == 400
        for st in ["REACHED_PICKUP", "LOADED", "IN_TRANSIT", "ARRIVED"]:
            r = requests.post(f"{BASE_URL}/loads/{lid}/stage", json={"stage": st}, headers=dh)
            assert r.status_code == 200, f"{st}: {r.text}"
        assert "delivery_otp" not in r.json() or r.json().get("delivery_otp") is None
        otp = requests.get(f"{BASE_URL}/loads/{lid}", headers=shipper).json()["delivery_otp"]
        assert otp and len(otp) == 4
        # SOS
        r = requests.post(f"{BASE_URL}/loads/{lid}/sos", json={"message": "TEST_sos"}, headers=dh)
        assert r.status_code == 200, r.text
        sid = r.json()["id"]
        assert any(x["id"] == sid for x in requests.get(f"{BASE_URL}/admin/sos", headers=admin).json())
        assert requests.post(f"{BASE_URL}/admin/sos/{sid}/resolve", headers=admin).status_code == 200
        assert not any(x["id"] == sid for x in requests.get(f"{BASE_URL}/admin/sos", headers=admin).json())
        # deliver
        w0 = requests.get(f"{BASE_URL}/wallet", headers=dh).json()
        assert requests.post(f"{BASE_URL}/loads/{lid}/deliver", json={"otp": "0000" if otp != "0000" else "1111"}, headers=dh).status_code == 400
        r = requests.post(f"{BASE_URL}/loads/{lid}/deliver", json={"otp": otp}, headers=dh)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["status"] == "DELIVERED" and d["commission_amount"] == 0
        CREATED["payout"] += d["driver_payout"]
        w1 = requests.get(f"{BASE_URL}/wallet", headers=dh).json()
        bal = lambda w: w.get("wallet_balance", w.get("balance"))
        assert round(bal(w1) - bal(w0), 2) == round(d["driver_payout"], 2), (w0, w1)
        # invoice with token query
        tok = shipper["Authorization"].split()[1]
        r = requests.get(f"{BASE_URL}/loads/{lid}/invoice", params={"token": tok})
        assert r.status_code == 200 and "INV-" in r.text


# ---------- Automated marketplace
class TestMarketplace:
    def test_auto_mode_book_and_commission(self, admin, shipper, driver):
        dh, du = driver
        r = requests.put(f"{BASE_URL}/admin/settings", json={"is_automated_marketplace": True}, headers=admin)
        assert r.status_code == 200, r.text
        try:
            mismatch = make_load(shipper, "MINI_TRUCK")
            assert mismatch["status"] == "LIVE_MARKETPLACE"
            assert requests.post(f"{BASE_URL}/loads/{mismatch['id']}/book", headers=dh).status_code == 400
            load = make_load(shipper)
            lid = load["id"]
            assert any(x["id"] == lid for x in requests.get(f"{BASE_URL}/loads?scope=available", headers=dh).json())
            r = requests.post(f"{BASE_URL}/loads/{lid}/book", headers=dh)
            assert r.status_code == 200, r.text
            for st in ["REACHED_PICKUP", "LOADED", "IN_TRANSIT", "ARRIVED"]:
                assert requests.post(f"{BASE_URL}/loads/{lid}/stage", json={"stage": st}, headers=dh).status_code == 200
            otp = requests.get(f"{BASE_URL}/loads/{lid}", headers=shipper).json()["delivery_otp"]
            d = requests.post(f"{BASE_URL}/loads/{lid}/deliver", json={"otp": otp}, headers=dh).json()
            CREATED["payout"] += d["driver_payout"]
            assert d["commission_amount"] > 0
            assert round(d["commission_amount"] + d["driver_payout"], 2) == round(d["quoted_price"], 2)
            led = requests.get(f"{BASE_URL}/admin/ledger", headers=admin).json()
            items = led if isinstance(led, list) else led.get("items", led.get("entries", []))
            assert any(x.get("load_id") == lid and x["transaction_type"] == "COMMISSION_DEDUCTION" for x in items)
        finally:
            r = requests.put(f"{BASE_URL}/admin/settings", json={"is_automated_marketplace": False}, headers=admin)
            assert r.json()["is_automated_marketplace"] is False


# ---------- Compliance
class TestCompliance:
    def test_driver_onboarding_approve_reject(self, admin):
        _, h, u = register("DRIVER")
        up = requests.post(f"{BASE_URL}/files/upload", files={"file": ("lic.png", PNG, "image/png")}, headers=h)
        assert up.status_code == 200, up.text
        url = up.json().get("url") or up.json().get("path")
        assert url
        r = requests.put(f"{BASE_URL}/compliance/license", json={"license_number": "TN01TEST123", "license_expiry": FUTURE, "license_doc_url": url}, headers=h)
        assert r.status_code == 200, r.text
        vn = "TN" + str(random.randint(10, 99)) + "TS" + str(random.randint(1000, 9999))
        r = requests.post(f"{BASE_URL}/vehicles", json={"vehicle_number": vn, "vehicle_type": "TRUCK_14FT", "capacity_tons": 7}, headers=h)
        assert r.status_code == 201, r.text
        vid = r.json()["id"]
        CREATED["vehicles"].append(vid)
        # not verified -> cannot go online
        assert requests.patch(f"{BASE_URL}/vehicles/{vid}/availability", json={"is_available": True}, headers=h).status_code == 403
        for t in ["RC", "PERMIT", "INSURANCE", "FC"]:
            r = requests.put(f"{BASE_URL}/vehicles/{vid}/documents", json={"doc_type": t, "doc_url": url, "expiry": FUTURE}, headers=h)
            assert r.status_code == 200, f"{t}: {r.text}"
        r = requests.put(f"{BASE_URL}/vehicles/{vid}/documents", json={"doc_type": "FC", "doc_url": url, "expiry": "2020-01-01"}, headers=h)
        assert r.status_code == 400
        r = requests.put(f"{BASE_URL}/vehicles/{vid}/gps", json={"gps_device_id": "TESTGPS001", "gps_provider": "Fleetx"}, headers=h)
        assert r.status_code == 200, r.text
        q = requests.get(f"{BASE_URL}/admin/compliance/queue", headers=admin)
        assert q.status_code == 200 and u["id"] in str(q.json())
        r = requests.post(f"{BASE_URL}/admin/compliance/vehicles/{vid}/gps-ping", headers=admin)
        assert r.status_code == 200, r.text
        # reject requires reason
        r = requests.post(f"{BASE_URL}/admin/compliance/driver/{u['id']}/decision", json={"approve": False}, headers=admin)
        assert r.status_code in (400, 422), r.text
        r = requests.post(f"{BASE_URL}/admin/compliance/driver/{u['id']}/decision", json={"approve": False, "reason": "TEST blurry"}, headers=admin)
        assert r.status_code == 200, r.text
        r = requests.post(f"{BASE_URL}/admin/compliance/driver/{u['id']}/decision", json={"approve": True}, headers=admin)
        assert r.status_code == 200, r.text
        r = requests.post(f"{BASE_URL}/admin/compliance/vehicles/{vid}/decision", json={"approve": True}, headers=admin)
        assert r.status_code == 200, r.text
        r = requests.patch(f"{BASE_URL}/vehicles/{vid}/availability", json={"is_available": True}, headers=h)
        assert r.status_code == 200, r.text
        assert requests.get(f"{BASE_URL}/compliance/me", headers=h).json()["can_operate"] is True


# ---------- Doc URL ownership (iteration 2 fix)
class TestDocOwnership:
    def test_foreign_and_external_doc_urls_rejected(self):
        _, h1, _ = register("DRIVER")
        _, h2, _ = register("DRIVER")
        up = requests.post(f"{BASE_URL}/files/upload", files={"file": ("lic.png", PNG, "image/png")}, headers=h1)
        assert up.status_code == 200, up.text
        own_url = up.json()["url"]
        CREATED.setdefault("files", []).append(up.json()["path"])
        assert own_url.startswith("/api/files/")
        lic = {"license_number": "TN01OWN1234", "license_expiry": FUTURE}
        # driver2 tries driver1's file -> 400
        r = requests.put(f"{BASE_URL}/compliance/license", json={**lic, "license_doc_url": own_url}, headers=h2)
        assert r.status_code == 400, r.text
        # external / bogus urls -> 400
        for bad in ["https://evil.example.com/x.png", "/api/files/does-not-exist.png", "seed", "/api/files/../" + up.json()["path"]]:
            r = requests.put(f"{BASE_URL}/compliance/license", json={**lic, "license_doc_url": bad}, headers=h1)
            assert r.status_code == 400, f"{bad}: {r.status_code} {r.text}"
        # own url -> 200 and persisted
        r = requests.put(f"{BASE_URL}/compliance/license", json={**lic, "license_doc_url": own_url}, headers=h1)
        assert r.status_code == 200, r.text
        me = requests.get(f"{BASE_URL}/compliance/me", headers=h1).json()
        assert me["user"]["license_doc_url"] == own_url and me["user"]["license_number"] == "TN01OWN1234"
        # vehicle docs: driver2's vehicle with driver1's file -> 400; own file -> 200
        vn = "TN" + str(random.randint(10, 99)) + "OW" + str(random.randint(1000, 9999))
        r = requests.post(f"{BASE_URL}/vehicles", json={"vehicle_number": vn, "vehicle_type": "TRUCK_14FT", "capacity_tons": 7}, headers=h2)
        assert r.status_code == 201, r.text
        vid = r.json()["id"]
        CREATED["vehicles"].append(vid)
        r = requests.put(f"{BASE_URL}/vehicles/{vid}/documents", json={"doc_type": "RC", "doc_url": own_url}, headers=h2)
        assert r.status_code == 400, r.text
        r = requests.put(f"{BASE_URL}/vehicles/{vid}/documents", json={"doc_type": "RC", "doc_url": "https://evil.example.com/rc.png"}, headers=h2)
        assert r.status_code == 400, r.text
        up2 = requests.post(f"{BASE_URL}/files/upload", files={"file": ("rc.png", PNG, "image/png")}, headers=h2)
        CREATED["files"].append(up2.json()["path"])
        r = requests.put(f"{BASE_URL}/vehicles/{vid}/documents", json={"doc_type": "RC", "doc_url": up2.json()["url"]}, headers=h2)
        assert r.status_code == 200, r.text
        v = requests.get(f"{BASE_URL}/compliance/me", headers=h2).json()["vehicles"][0]
        assert v["rc_doc_url"] == up2.json()["url"]



# ---------- Fare rules / expiry / payments
class TestMisc:
    def test_fare_rules(self, admin):
        rules = requests.get(f"{BASE_URL}/fare-rules", headers=admin).json()
        rule = next(x for x in rules if x["vehicle_type"] == "MINI_TRUCK")
        bad = {"base_fare": 500, "per_km_rate": 18, "min_fare_cap": 9000, "max_fare_cap": 100}
        assert requests.put(f"{BASE_URL}/admin/fare-rules/MINI_TRUCK", json=bad, headers=admin).status_code == 400
        keep = {k: rule[k] for k in ("base_fare", "per_km_rate", "min_fare_cap", "max_fare_cap", "waiting_charge_per_hour")}
        r = requests.put(f"{BASE_URL}/admin/fare-rules/MINI_TRUCK", json=keep, headers=admin)
        assert r.status_code == 200, r.text

    def test_expiry_check(self, admin):
        r = requests.post(f"{BASE_URL}/admin/expiry-check", headers=admin)
        assert r.status_code == 200, r.text

    def test_payments_not_configured(self, shipper):
        r = requests.post(f"{BASE_URL}/payments/razorpay/order", json={"purpose": "WALLET_TOPUP", "amount": 500}, headers=shipper)
        assert r.status_code in (503, 422), r.text
        print("order:", r.status_code, r.text[:200])
        assert requests.get(f"{BASE_URL}/wallet", headers=shipper).status_code == 200

    def test_admin_forbidden_for_shipper(self, shipper):
        assert requests.get(f"{BASE_URL}/admin/settings", headers=shipper).status_code == 403
