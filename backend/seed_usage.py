import sys
import os

# Ensure backend directory is in path for imports
sys.path.append(os.path.dirname(os.path.abspath(__file__)))

from db_config import get_connection, release_connection
import random

def seed_usage():
    conn = get_connection()
    try:
        cur = conn.cursor()
        # Find all session_ids and their tenant_ids
        cur.execute("SELECT DISTINCT session_id, tenant_id FROM conversation_memory")
        sessions = cur.fetchall()
        
        count = 0
        for session_id, tenant_id in sessions:
            # Check if usage_logs already exist for this session
            cur.execute("SELECT COUNT(*) FROM usage_logs WHERE session_id = %s", (session_id,))
            if cur.fetchone()[0] == 0:
                # Insert a dummy usage log
                prompt_tokens = random.randint(100, 500)
                completion_tokens = random.randint(50, 200)
                total_tokens = prompt_tokens + completion_tokens
                credits_burned = round(total_tokens / 1000 * 5, 2) # Assume 5 credits per 1k tokens
                
                # Fetch a random date from conversation memory for this session to make it look realistic
                cur.execute("SELECT created_at FROM conversation_memory WHERE session_id = %s ORDER BY created_at ASC LIMIT 1", (session_id,))
                created_at = cur.fetchone()[0]
                
                cur.execute(
                    """
                    INSERT INTO usage_logs 
                    (tenant_id, session_id, model, prompt_tokens, completion_tokens, total_tokens, credits_burned, created_at)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (tenant_id, session_id, 'gpt-4o-mini', prompt_tokens, completion_tokens, total_tokens, credits_burned, created_at)
                )
                count += 1
        conn.commit()
        print(f"Successfully seeded usage_logs for {count} sessions.")
    except Exception as e:
        print(f"Error seeding: {e}")
    finally:
        release_connection(conn)

if __name__ == "__main__":
    seed_usage()
