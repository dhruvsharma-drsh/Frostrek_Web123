import os

with open('app.py', 'r', encoding='utf-8') as f:
    lines = f.readlines()

start_idx, end_idx = -1, -1

for i, line in enumerate(lines):
    if line.startswith("@app.get(\"/auth/google\")"):
        start_idx = i
    if line.startswith("@app.get(\"/auth/slack\")"):
        end_idx = i - 1
        break

if start_idx != -1 and end_idx != -1:
    routes_code = "".join(lines[start_idx:end_idx+1])
    routes_code = routes_code.replace("@app.", "@router.")

    imports = """from fastapi import APIRouter, Request, HTTPException, Depends
from fastapi.responses import JSONResponse, RedirectResponse
import os, urllib.parse, logging
from datetime import datetime
from db_config import get_connection, release_connection
from config import settings
from utils.auth import get_tenant_id as _get_tenant_id
from services.redis_client import get_redis_client
import google_auth_oauthlib.flow
from googleapiclient.discovery import build
from google.oauth2.credentials import Credentials

logger = logging.getLogger(__name__)

router = APIRouter()

"""

    os.makedirs('routes', exist_ok=True)
    with open('routes/google_oauth.py', 'w', encoding='utf-8') as f:
        f.write(imports + routes_code)

    del lines[start_idx:end_idx+1]

    for i, line in enumerate(lines):
        if "app.include_router(whatsapp_auth_router)" in line:
            lines.insert(i+1, "from routes.google_oauth import router as google_oauth_router\n")
            lines.insert(i+2, "app.include_router(google_oauth_router)\n")
            break

    with open('app.py', 'w', encoding='utf-8') as f:
        f.writelines(lines)
    print("Created routes/google_oauth.py and updated app.py")
else:
    print(f"Could not find endpoints. {start_idx},{end_idx}")
