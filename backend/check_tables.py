import os
import psycopg2
from dotenv import load_dotenv

load_dotenv('.env.development')
load_dotenv('.env')
db_url = os.getenv('DATABASE_URL')
if not db_url:
    print("DATABASE_URL not set")
    exit(1)

conn = psycopg2.connect(db_url)
cur = conn.cursor()
cur.execute("SELECT table_name FROM information_schema.tables WHERE table_schema='public'")
tables = set(r[0] for r in cur.fetchall())

target_tables = [
    "subscription_plans",
    "tenant_subscriptions",
    "conversation_usage_periods",
    "conversation_usage_events",
    "billing_charges",
    "billing_webhook_events"
]

print("=== Target Subscription/Billing Tables Check ===")
for t in target_tables:
    status = "PRESENT [EXISTS]" if t in tables else "MISSING [NOT FOUND]"
    print(f"{t}: {status}")

print("\n=== All Public Tables in Database ===")
for t in sorted(tables):
    print(f"- {t}")

cur.close()
conn.close()
