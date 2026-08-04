import urllib.request
import urllib.error
import json

endpoints = [
    ("/auth/slack/status?tenant_id=default", "GET"),
    ("/api/tenant/ai-insights/generate", "POST"),
    ("/tenant/clear-cache", "POST")
]

for ep, method in endpoints:
    url = f"http://127.0.0.1:8000{ep}"
    req = urllib.request.Request(url, method=method)
    req.add_header('Authorization', 'Bearer test_debug_token_123')
    if method == "POST":
        req.add_header('Content-Type', 'application/json')
        req.data = b'{}'
    try:
        resp = urllib.request.urlopen(req)
        print(f"{ep}: {resp.status}")
    except urllib.error.HTTPError as e:
        print(f"{ep}: {e.code} - {e.read()}")
    except Exception as e:
        print(f"{ep}: {e}")
