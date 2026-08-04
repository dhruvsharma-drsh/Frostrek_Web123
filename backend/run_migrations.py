import db_config
import psycopg2

conn = db_config.get_connection()
cur = conn.cursor()

    queries = [
        "ALTER TABLE tenant_features ADD COLUMN IF NOT EXISTS ai_insights_enabled BOOLEAN DEFAULT FALSE;",
        "CREATE UNIQUE INDEX IF NOT EXISTS tenant_features_tenant_id_feature_key ON tenant_features (tenant_id, feature);",
    ]

for q in queries:
    try:
        cur.execute(q)
        conn.commit()
        print("Success:", q)
    except psycopg2.Error as e:
        conn.rollback()
        print("Failed:", q)
        print("Error:", e)

cur.close()
db_config.release_connection(conn)
