from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from core import get_db, current_user, require_roles, now_iso, now

router = APIRouter(prefix="/api/compliance", tags=["Compliance"])

class ComplianceUpdate(BaseModel):
    rc_doc_url: str | None = None
    permit_doc_url: str | None = None
    permit_expiry: str | None = None
    insurance_doc_url: str | None = None
    insurance_expiry: str | None = None
    fc_doc_url: str | None = None
    fc_expiry: str | None = None
    gps_device_id: str | None = None
    gps_provider: str | None = None

def eligible_vehicle(vehicle: dict) -> bool:
    """Check if vehicle documents are verified and compliant."""
    if not vehicle:
        return False
    return bool(vehicle.get("is_compliance_verified") or vehicle.get("verification_status") == "VERIFIED")

@router.get("/status")
async def get_compliance_status(user: dict = Depends(current_user)):
    pool = await get_db()
    async with pool.acquire() as conn:
        if user["role"] == "DRIVER":
            vehicle = await conn.fetchrow("SELECT * FROM vehicles WHERE owner_id = $1", user["id"])
            return {"vehicle": dict(vehicle) if vehicle else None}
        elif user["role"] == "ADMIN":
            vehicles = await conn.fetch("SELECT * FROM vehicles")
            return {"vehicles": [dict(v) for v in vehicles]}
    return {"vehicles": []}

@router.post("/update")
async def update_compliance(data: ComplianceUpdate, user: dict = Depends(require_roles("DRIVER"))):
    pool = await get_db()
    async with pool.acquire() as conn:
        vehicle = await conn.fetchrow("SELECT * FROM vehicles WHERE owner_id = $1", user["id"])
        if not vehicle:
            raise HTTPException(404, "Vehicle not found for driver")
        
        await conn.execute("""
            UPDATE vehicles SET 
                rc_doc_url = COALESCE($1, rc_doc_url),
                permit_doc_url = COALESCE($2, permit_doc_url),
                permit_expiry = COALESCE($3, permit_expiry),
                insurance_doc_url = COALESCE($4, insurance_doc_url),
                insurance_expiry = COALESCE($5, insurance_expiry),
                fc_doc_url = COALESCE($6, fc_doc_url),
                fc_expiry = COALESCE($7, fc_expiry),
                gps_device_id = COALESCE($8, gps_device_id),
                gps_provider = COALESCE($9, gps_provider),
                location_updated_at = $10
            WHERE owner_id = $11
        """, data.rc_doc_url, data.permit_doc_url, data.permit_expiry, 
             data.insurance_doc_url, data.insurance_expiry, data.fc_doc_url, 
             data.fc_expiry, data.gps_device_id, data.gps_provider, now_iso(), user["id"])
            
    return {"status": "success", "message": "Compliance docs updated successfully"}

async def run_expiry_check():
    """Background task to check for expired documents and update compliance status."""
    pool = await get_db()
    async with pool.acquire() as conn:
        vehicles = await conn.fetch("SELECT * FROM vehicles")
        today_date = now().date()
        for v in vehicles:
            v_dict = dict(v)
            expired = False
            for exp_field in ("permit_expiry", "insurance_expiry", "fc_expiry"):
                exp_val = v_dict.get(exp_field)
                if exp_val:
                    try:
                        exp_date = datetime.strptime(exp_val, "%Y-%m-%d").date()
                        if exp_date < today_date:
                            expired = True
                    except ValueError:
                        pass
            if expired:
                await conn.execute("UPDATE vehicles SET is_compliance_verified = FALSE WHERE id = $1", v_dict["id"])