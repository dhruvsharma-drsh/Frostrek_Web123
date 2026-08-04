
import os
import sys
sys.path.append('.')
from db_config import get_connection

sql_file = 'sql/20260723_handoff_requests.sql'
with open(sql_file, 'r') as f:
    sql = f.read()

conn = get_connection()
try:
    cur = conn.cursor()
    cur.execute(sql)
    conn.commit()
    print('Migration applied successfully!')
except Exception as e:
    print(f'Failed: {e}')
finally:
    conn.close()

