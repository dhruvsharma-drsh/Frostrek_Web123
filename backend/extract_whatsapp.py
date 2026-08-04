import os

with open('app.py', 'r', encoding='utf-8') as f:
    lines = f.readlines()

start1, end1 = -1, -1
start2, end2 = -1, -1

for i, line in enumerate(lines):
    if line.startswith("@app.post(\"/auth/whatsapp/save\")"):
        start1 = i
    if line.startswith("@app.get(\"/admin.html\")"):
        end1 = i - 1
    if line.startswith("@app.get(\"/whatsapp/status\")"):
        if i > 1 and "Token exchange is handled by frontend" in lines[i-1]:
            start2 = i - 2
        else:
            start2 = i
    if line.startswith("@app.get(\"/widget.js\")"):
        end2 = i - 1

if start1 != -1 and end1 != -1 and start2 != -1 and end2 != -1:
    routes_code = "".join(lines[start1:end1+1]) + "".join(lines[start2:end2+1])
    routes_code = routes_code.replace("@app.", "@router.")

    imports = """from fastapi import APIRouter, Request, HTTPException, Depends
from fastapi.responses import JSONResponse
import uuid, secrets, bcrypt, jwt, os, urllib.parse, base64, json, requests, time
from datetime import datetime, timedelta
from db_config import get_connection, release_connection
from config import settings
from utils.auth import get_tenant_id as _get_tenant_id
from utils.sanitization import mask_email_for_logs as _mask_email_for_logs, mask_phone_for_logs as _mask_phone_for_logs
import logging
from cryptography.fernet import Fernet

logger = logging.getLogger(__name__)

router = APIRouter()

"""

    os.makedirs('routes', exist_ok=True)
    with open('routes/whatsapp_auth.py', 'w', encoding='utf-8') as f:
        f.write(imports + routes_code)

    # delete chunks in reverse order so indices don't shift
    del lines[start2:end2+1]
    del lines[start1:end1+1]

    for i, line in enumerate(lines):
        if "app.include_router(profile_router)" in line:
            lines.insert(i+1, "from routes.whatsapp_auth import router as whatsapp_auth_router\n")
            lines.insert(i+2, "app.include_router(whatsapp_auth_router)\n")
            break

    with open('app.py', 'w', encoding='utf-8') as f:
        f.writelines(lines)
    print("Created routes/whatsapp_auth.py and updated app.py")
else:
    print(f"Could not find endpoints. {start1},{end1} / {start2},{end2}")
