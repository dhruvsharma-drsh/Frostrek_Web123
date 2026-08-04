import psycopg2
from db_config import get_connection
conn = get_connection()
cur = conn.cursor()
try:
    tenant_id = 'fb6a163c-f331-4b64-bad9-4cef8c4f6cbd' # dummy
    days = 30
    limit = 8
    cur.execute('''
        WITH words AS (
            SELECT regexp_split_to_table(
                lower(regexp_replace(content, '[^a-zA-Z ]', ' ', 'g')),
                '\\s+'
            ) AS word
            FROM conversation_memory
            WHERE tenant_id = %s
              AND role = 'user'
              AND created_at >= NOW() - (%s * INTERVAL '1 day')
              AND length(content) > 3
        )
        SELECT word, COUNT(*) as freq
        FROM words
        WHERE length(word) > 3
          AND word NOT IN (
            'what','when','where','which','that','this','with'
          )
        GROUP BY word
        ORDER BY freq DESC
        LIMIT %s
    ''', (tenant_id, days, limit))
    print("Success")
except Exception as e:
    print("Error:", e)
