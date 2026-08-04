import os

with open('app.py', 'r', encoding='utf-8') as f:
    lines = f.readlines()

auth_part1 = lines[466:1031]
auth_part2 = lines[2050:2058]

routes_code = "".join(auth_part1) + "".join(auth_part2)
routes_code = routes_code.replace("@app.", "@router.")

imports = """from fastapi import APIRouter, Request, HTTPException, Depends
from fastapi.responses import JSONResponse
import uuid, secrets, bcrypt, jwt, os
from datetime import datetime, timedelta
from db_config import get_connection, release_connection
from config import settings
from middleware.credit_guard import add_credits
from utils.auth import get_tenant_id as _get_tenant_id
import logging

logger = logging.getLogger(__name__)

router = APIRouter()

"""

os.makedirs('routes', exist_ok=True)
with open('routes/auth.py', 'w', encoding='utf-8') as f:
    f.write(imports + routes_code)

print("Created routes/auth.py")
