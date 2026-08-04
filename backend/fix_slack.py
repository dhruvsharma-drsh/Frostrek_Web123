import os

with open('routes/slack_oauth.py', 'r', encoding='utf-8') as f:
    slack_lines = f.readlines()

split_idx = -1
for i, line in enumerate(slack_lines):
    if line.startswith("# ---- Chat endpoint ----"):
        split_idx = i
        break

if split_idx != -1:
    extracted_lines = slack_lines[split_idx:]
    slack_lines = slack_lines[:split_idx]
    
    # write back slack_oauth
    with open('routes/slack_oauth.py', 'w', encoding='utf-8') as f:
        f.writelines(slack_lines)
        
    # transform extracted lines
    extracted_text = "".join(extracted_lines)
    extracted_text = extracted_text.replace("@router.", "@app.")
    
    with open('app.py', 'r', encoding='utf-8') as f:
        app_lines = f.readlines()
        
    insert_idx = -1
    for i, line in enumerate(app_lines):
        if line.startswith("@app.delete(\"/tenant/knowledge/{filename:path}\")"):
            insert_idx = i
            break
            
    if insert_idx != -1:
        # insert extracted text right before insert_idx
        app_lines.insert(insert_idx, extracted_text + "\n")
        
        with open('app.py', 'w', encoding='utf-8') as f:
            f.writelines(app_lines)
        print("Successfully restored code to app.py")
    else:
        print("Could not find insert index in app.py")
else:
    print("Could not find split index in slack_oauth.py")
