import os
import psycopg2
from dotenv import load_dotenv

# Use absolute path to backend/.env or frosty-langgraph/.env
dotenv_path = os.path.join(os.getcwd(), '.env')
load_dotenv(dotenv_path)

DATABASE_URL = os.getenv("DATABASE_URL")
if not DATABASE_URL:
    print("Error: DATABASE_URL not found in .env")
    exit(1)

print(f"Connecting to database...")

try:
    conn = psycopg2.connect(DATABASE_URL)
    conn.autocommit = True
    cur = conn.cursor()

    # 1. Ensure pgvector is enabled
    print("Ensuring pgvector extension is enabled...")
    cur.execute("CREATE EXTENSION IF NOT EXISTS vector;")

    # 2. Re-create the table with VECTOR(768)
    print("Resetting and creating table 'knowledge_base_gemini' (768 dims)...")
    cur.execute("DROP TABLE IF EXISTS knowledge_base_gemini;")
    cur.execute("""
        CREATE TABLE IF NOT EXISTS knowledge_base_gemini (
            id UUID PRIMARY KEY,
            tenant_id TEXT,
            chunk_text TEXT,
            embedding VECTOR(768),
            source_url TEXT,
            page_type TEXT,
            section TEXT,
            category TEXT,
            scrape_job_id TEXT,
            created_at TIMESTAMP DEFAULT NOW()
        );
    """)

    # 3. Add index
    print("Creating index for cosine similarity...")
    try:
        cur.execute("CREATE INDEX IF NOT EXISTS idx_gemini_embedding ON knowledge_base_gemini USING hnsw (embedding vector_cosine_ops);")
    except Exception as e:
        print(f"Index creation warning (might already exist or extension version issue): {e}")

    # 4. Verify
    cur.execute("SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_name = 'knowledge_base_gemini');")
    exists = cur.fetchone()[0]
    print(f"Verification: Table existence = {exists}")

    cur.close()
    conn.close()
    print("Database initialization complete.")

except Exception as e:
    print(f"Database error: {e}")
    exit(1)
