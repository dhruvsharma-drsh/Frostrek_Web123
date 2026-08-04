import os

with open('app.py', 'r', encoding='utf-8') as f:
    lines = f.readlines()

start_idx, end_idx = -1, -1

# We will just extract from the takeover endpoint down to the websocket
for i, line in enumerate(lines):
    if line.startswith("@app.post(\"/admin/sessions/{session_id}/takeover\")"):
        start_idx = i
    if line.startswith("@app.websocket(\"/ws/admin/{tenant_id}\")"):
        end_idx = i - 1
        break

if start_idx != -1 and end_idx != -1:
    routes_code = "".join(lines[start_idx:end_idx+1])
    routes_code = routes_code.replace("@app.", "@router.")

    imports = """from fastapi import APIRouter, Request, HTTPException, Depends, Header
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel
from typing import Optional, Dict, Any
import logging, json, time, asyncio
from datetime import datetime
from db_config import get_connection, release_connection
from config import settings
from utils.auth import get_tenant_id as _get_tenant_id
from utils.sanitization import sanitize_text
from services.redis_client import get_redis_client, get_async_redis_client

logger = logging.getLogger(__name__)

router = APIRouter()

"""

    os.makedirs('routes', exist_ok=True)
    with open('routes/admin_live.py', 'w', encoding='utf-8') as f:
        f.write(imports + routes_code)

    del lines[start_idx:end_idx+1]

    for i, line in enumerate(lines):
        if "app.include_router(super_admin_router)" in line:
            lines.insert(i+1, "from routes.admin_live import router as admin_live_router\n")
            lines.insert(i+2, "app.include_router(admin_live_router)\n")
            break

    with open('app.py', 'w', encoding='utf-8') as f:
        f.writelines(lines)
    print("Created routes/admin_live.py and updated app.py")
else:
    print(f"Could not find endpoints. {start_idx},{end_idx}")
