# Helper: submit compliance docs for a TEST_ UI-registered driver (used for admin review UI test)
import base64, os, random, sys
from datetime import date, timedelta
import requests

B = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
phone = sys.argv[1]
FUT = (date.today() + timedelta(days=300)).isoformat()
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
h = {"Authorization": "Bearer " + requests.post(f"{B}/auth/login", json={"phone": phone, "password": "Test@123"}).json()["token"]}
up = requests.post(f"{B}/files/upload", files={"file": ("d.png", PNG, "image/png")}, headers=h).json()
url = up.get("url") or up.get("path")
print(requests.put(f"{B}/compliance/license", json={"license_number": "TN99TESTUI01", "license_expiry": FUT, "license_doc_url": url}, headers=h).status_code)
v = requests.post(f"{B}/vehicles", json={"vehicle_number": f"TN{random.randint(10,99)}UI{random.randint(1000,9999)}", "vehicle_type": "TRUCK_14FT", "capacity_tons": 7}, headers=h).json()
print("vehicle", v["id"])
for t in ["RC", "PERMIT", "INSURANCE", "FC"]:
    print(t, requests.put(f"{B}/vehicles/{v['id']}/documents", json={"doc_type": t, "doc_url": url, "expiry": FUT}, headers=h).status_code)
print("gps", requests.put(f"{B}/vehicles/{v['id']}/gps", json={"gps_device_id": "TESTUIGPS1", "gps_provider": "Fleetx"}, headers=h).status_code)
