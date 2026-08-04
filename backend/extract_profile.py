import os

with open('app.py', 'r', encoding='utf-8') as f:
    lines = f.readlines()

start_idx, end_idx = -1, -1

for i, line in enumerate(lines):
    if line.startswith("@app.put(\"/auth/profile\")"):
        start_idx = i
    if line.startswith("@app.post(\"/auth/whatsapp/save\")"):
        end_idx = i - 1
        break

if start_idx != -1 and end_idx != -1:
    routes_code = "".join(lines[start_idx:end_idx+1])
    routes_code = routes_code.replace("@app.", "@router.")

    imports = """from fastapi import APIRouter, Request, HTTPException, Depends
from fastapi.responses import JSONResponse, RedirectResponse
import uuid, secrets, bcrypt, jwt, os, urllib.parse
from datetime import datetime, timedelta
from db_config import get_connection, release_connection
from config import settings
from utils.auth import get_tenant_id as _get_tenant_id
from utils.sanitization import _mask_email_for_logs, _mask_phone_for_logs
from services.notification import _send_profile_email_change_emails, _build_profile_email_confirmation_link, _send_phone_otp_sms
from services.redis_client import get_redis_client
import logging

logger = logging.getLogger(__name__)

router = APIRouter()

"""

    os.makedirs('routes', exist_ok=True)
    with open('routes/profile.py', 'w', encoding='utf-8') as f:
        f.write(imports + routes_code)

    del lines[start_idx:end_idx+1]

    for i, line in enumerate(lines):
        if "app.include_router(auth_router)" in line:
            lines.insert(i+1, "from routes.profile import router as profile_router\n")
            lines.insert(i+2, "app.include_router(profile_router)\n")
            break

    with open('app.py', 'w', encoding='utf-8') as f:
        f.writelines(lines)
    print("Created routes/profile.py and updated app.py")
else:
    print(f"Could not find endpoints. {start_idx},{end_idx}")
