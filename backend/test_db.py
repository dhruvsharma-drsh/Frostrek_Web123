from db_config import get_connection
conn = get_connection()
cur = conn.cursor()
try:
    cur.execute("SELECT tenant_id, connected FROM tenant_google_accounts")
    print("accounts:", cur.fetchall())
except Exception as e:
    print("accounts err:", e)
    conn.rollback()

try:
    cur.execute("SELECT tenant_id, connected FROM google_oauth_tokens")
    print("legacy:", cur.fetchall())
except Exception as e:
    print("legacy err:", e)
conn.close()
