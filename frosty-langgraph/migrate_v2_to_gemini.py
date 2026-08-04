import os
import psycopg2
import uuid
from dotenv import load_dotenv

from services.llm_client import get_genai_client, is_llm_configured

dotenv_path = os.path.join(os.getcwd(), '.env')
load_dotenv(dotenv_path)

DATABASE_URL = os.getenv("DATABASE_URL")

if not DATABASE_URL or not is_llm_configured():
    print("Error: DATABASE_URL or Vertex AI credentials not found in .env")
    exit(1)

client = get_genai_client()

try:
    conn = psycopg2.connect(DATABASE_URL)
    conn.autocommit = True
    cur = conn.cursor()

    print("Fetching chunks from knowledge_base_v2...")
    cur.execute("SELECT id, tenant_id, chunk_text, category, source_url FROM knowledge_base_v2 WHERE chunk_text IS NOT NULL;")
    rows = cur.fetchall()
    
    print(f"Found {len(rows)} chunks to migrate. Generating Gemini embeddings...")
    
    success_count = 0
    for row in rows:
        old_id, tenant_id, chunk_text, category, source_url = row
        
        try:
            # 1. Generate new Gemini embedding
            response = client.models.embed_content(
                model="gemini-embedding-001",
                contents=chunk_text
            )
            embedding = response.embeddings[0].values
            
            # 2. Insert into the active knowledge_base_gemini table
            new_id = str(uuid.uuid4())
            cur.execute("""
                INSERT INTO knowledge_base_gemini 
                (id, tenant_id, chunk_text, category, source_url, embedding)
                VALUES (%s, %s, %s, %s, %s, %s::vector)
            """, (new_id, tenant_id, chunk_text, category, source_url, embedding))
            
            success_count += 1
            if success_count % 50 == 0:
                print(f"Migrated {success_count}/{len(rows)} chunks...")
                
        except Exception as e:
            print(f"Failed to migrate chunk {old_id}: {e}")

    print(f"\nMigration complete! Successfully migrated {success_count} chunks to the Gemini knowledge base.")

    cur.close()
    conn.close()

except Exception as e:
    print(f"Database error: {e}")
    exit(1)
