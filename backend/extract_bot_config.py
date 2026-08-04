import os

with open('app.py', 'r', encoding='utf-8') as f:
    lines = f.readlines()

start_idx, end_idx = -1, -1

for i, line in enumerate(lines):
    if line.startswith("@app.get(\"/api/tenant/bot-config\")"):
        start_idx = i
    if line.startswith("@app.get(\"/api/tenant/features\")"):
        end_idx = i - 1
        break

if start_idx != -1 and end_idx != -1:
    routes_code = "".join(lines[start_idx:end_idx+1])
    routes_code = routes_code.replace("@app.", "@router.")

    imports = """from fastapi import APIRouter, Request, HTTPException, Depends, Header
from fastapi.responses import JSONResponse
from typing import Optional, Dict, Any
import logging, json
from db_config import get_connection, release_connection
from config import settings
from utils.auth import get_tenant_id as _get_tenant_id
from utils.model_provider import OPENAI_MODEL_PREFIXES, GEMINI_DEFAULT_MODEL, infer_provider_from_model as _infer_provider_from_model, normalize_provider_model as _normalize_provider_model
from services import bot_config

logger = logging.getLogger(__name__)

router = APIRouter()

"""

    os.makedirs('routes', exist_ok=True)
    with open('routes/bot_config_routes.py', 'w', encoding='utf-8') as f:
        f.write(imports + routes_code)

    del lines[start_idx:end_idx+1]

    for i, line in enumerate(lines):
        if "app.include_router(tenant_router)" in line:
            lines.insert(i+1, "from routes.bot_config_routes import router as bot_config_router\n")
            lines.insert(i+2, "app.include_router(bot_config_router)\n")
            break

    with open('app.py', 'w', encoding='utf-8') as f:
        f.writelines(lines)
    print("Created routes/bot_config_routes.py and updated app.py")
else:
    print(f"Could not find endpoints. {start_idx},{end_idx}")
