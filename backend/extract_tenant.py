import os

with open('app.py', 'r', encoding='utf-8') as f:
    lines = f.readlines()

start_idx, end_idx = -1, -1

for i, line in enumerate(lines):
    if line.startswith("@app.get(\"/admin/leads\")"):
        start_idx = i
    if line.startswith("@app.get(\"/api/tenant/bot-config\")"):
        end_idx = i - 1
        break

if start_idx != -1 and end_idx != -1:
    routes_code = "".join(lines[start_idx:end_idx+1])
    routes_code = routes_code.replace("@app.", "@router.")

    imports = """from fastapi import APIRouter, Request, HTTPException, Depends, Header, UploadFile, File
from fastapi.responses import JSONResponse
from typing import Optional, Dict, Any
import os, json, logging, uuid
from datetime import datetime
from db_config import get_connection, release_connection
from config import settings
from utils.auth import get_tenant_id as _get_tenant_id
import bot_config

logger = logging.getLogger(__name__)

router = APIRouter()

"""

    os.makedirs('routes', exist_ok=True)
    with open('routes/tenant.py', 'w', encoding='utf-8') as f:
        f.write(imports + routes_code)

    del lines[start_idx:end_idx+1]

    for i, line in enumerate(lines):
        if "app.include_router(slack_oauth_router)" in line:
            lines.insert(i+1, "from routes.tenant import router as tenant_router\n")
            lines.insert(i+2, "app.include_router(tenant_router)\n")
            break

    with open('app.py', 'w', encoding='utf-8') as f:
        f.writelines(lines)
    print("Created routes/tenant.py and updated app.py")
else:
    print(f"Could not find endpoints. {start_idx},{end_idx}")
