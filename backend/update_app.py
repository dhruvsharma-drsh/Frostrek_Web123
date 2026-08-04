import os

with open('app.py', 'r', encoding='utf-8') as f:
    lines = f.readlines()

start1, end1 = -1, -1
start2, end2 = -1, -1

for i, line in enumerate(lines):
    if line.startswith("# ─── AUTH ENDPOINTS"):
        start1 = i
    if line.startswith("@app.put(\"/auth/profile\")"):
        end1 = i - 1
    if line.startswith("@app.post(\"/auth/logout\")"):
        start2 = i
    if line.startswith("@app.post(\"/auth/whatsapp/save\")"):
        end2 = i - 1

if start1 != -1 and end1 != -1 and start2 != -1 and end2 != -1:
    del lines[start2:end2+1]
    del lines[start1:end1+1]
    
    for i, line in enumerate(lines):
        if "app.include_router(billing_router)" in line:
            lines.insert(i, "from routes.auth import router as auth_router\n")
            lines.insert(i+1, "app.include_router(auth_router)\n")
            break
            
    with open('app.py', 'w', encoding='utf-8') as f:
        f.writelines(lines)
    print("Updated app.py successfully by searching lines")
else:
    print(f"Could not find endpoints. {start1},{end1} / {start2},{end2}")
