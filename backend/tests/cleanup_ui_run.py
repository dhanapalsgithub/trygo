# Cleanup for UI test run: restore manual mode, demo driver offline, delete UI-created records by id
import os
import requests
from pymongo import MongoClient

B = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
LOAD_IDS = ["a4c135b8-0326-4f7f-839f-a5cceccb26cd"]
USER_IDS = ["177ab4d5-6f4c-4667-98d5-b4edd0820283"]
VEH_IDS = []
PAYOUT = 20950.0

tok = lambda p, pw: {"Authorization": "Bearer " + requests.post(f"{B}/auth/login", json={"phone": p, "password": pw}).json()["token"]}
a = tok("9000000001", "Admin@123")
print("mode:", requests.put(f"{B}/admin/settings", json={"is_automated_marketplace": False}, headers=a).json()["is_automated_marketplace"])
d = tok("9000000003", "Driver@123")
print("offline:", requests.patch(f"{B}/vehicles/demo-vehicle-1/availability", json={"is_available": False}, headers=d).status_code)

env = dict(l.strip().split("=", 1) for l in open("/app/backend/.env") if "=" in l)
db = MongoClient(env["MONGO_URL"].strip('"'))[env["DB_NAME"].strip('"')]
print("loads:", db.loads.delete_many({"id": {"$in": LOAD_IDS}}).deleted_count)
print("ledger:", db.payments_ledger.delete_many({"load_id": {"$in": LOAD_IDS}}).deleted_count)
db.notifications.delete_many({"load_id": {"$in": LOAD_IDS}})
db.users.update_one({"phone": "+919000000003"}, {"$inc": {"wallet_balance": -PAYOUT}})
print("users:", db.users.delete_many({"id": {"$in": USER_IDS}}).deleted_count, "veh:", db.vehicles.delete_many({"id": {"$in": VEH_IDS}}).deleted_count)
print(db.users.find_one({"phone": "+919000000003"}, {"_id": 0, "wallet_balance": 1, "is_online": 1}))
print(db.vehicles.find_one({"id": "demo-vehicle-1"}, {"_id": 0, "is_available": 1}))
