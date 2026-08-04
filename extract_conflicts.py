
import os
files = [
    'frontend/src/app/dashboard/combined/page.tsx',
    'frontend/src/app/dashboard/settings/page.tsx',
    'frontend/src/app/dashboard/website/page.tsx',
    'frontend/src/app/dashboard/whatsapp/page.tsx',
    'frontend/src/components/UnifiedBotDashboard.tsx'
]

for file in files:
    if not os.path.exists(file):
        continue
    with open(file, 'r', encoding='utf-8') as f:
        lines = f.readlines()
    
    in_conflict = False
    conflict_lines = []
    for line in lines:
        if line.startswith('<<<<<<< HEAD'):
            in_conflict = True
            conflict_lines.append(line)
        elif line.startswith('======='):
            conflict_lines.append(line)
        elif line.startswith('>>>>>>>'):
            conflict_lines.append(line)
            in_conflict = False
            print(f'Conflict in {file}:')
            print(''.join(conflict_lines))
            conflict_lines = []
            print('---')
        elif in_conflict:
            conflict_lines.append(line)

