import urllib.request
import urllib.error
import json

endpoints = [
    "/api/tenant/analytics/top-topics",
    "/api/tenant/leads",
    "/api/tenant/conversations",
    "/api/tenant/meetings",
    "/api/tenant/features",
    "/api/tenant/bot-config",
    "/api/tenant/analytics/leads-over-time",
    "/auth/me"
]

for ep in endpoints:
    url = f"http://127.0.0.1:8000{ep}"
    req = urllib.request.Request(url)
    req.add_header('Authorization', 'Bearer test_debug_token_123')
    try:
        resp = urllib.request.urlopen(req)
        print(f"{ep}: {resp.status}")
    except urllib.error.HTTPError as e:
        print(f"{ep}: {e.code} - {e.read()}")
    except Exception as e:
        print(f"{ep}: {e}")
