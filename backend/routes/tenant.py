from fastapi import APIRouter, Request, HTTPException, Depends, Header, UploadFile, File, Form
from fastapi.responses import JSONResponse, Response
from typing import Optional, Dict, Any
import os, json, logging, uuid, jwt
from datetime import datetime
from db_config import get_connection, release_connection
from config import settings
from utils.auth import get_tenant_id as _get_tenant_id
from utils.sanitization import sanitize_text
from services import bot_config

logger = logging.getLogger(__name__)

router = APIRouter()


@router.get("/api/tenant/proposals")
@router.get("/tenant/proposals")
async def tenant_proposals(request: Request):
    """List proposals sent by the chatbot for this tenant."""
    try:
        tenant_id = _get_tenant_id(request)
        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                """
                SELECT id, session_id, recipient_name, recipient_email,
                       subject, filename,
                       (docx_data IS NOT NULL) AS has_document,
                       created_at
                FROM proposals
                WHERE tenant_id = %s
                ORDER BY created_at DESC
                LIMIT 200
                """,
                (tenant_id,),
            )
            rows = cur.fetchall()
            cur.close()
        finally:
            release_connection(conn)

        proposals = []
        for r in rows:
            session_id = r[1]
            name = (r[2] or "").strip()
            display_name = name if name else (f"Chat {session_id}" if session_id else "Unknown visitor")
            proposals.append(
                {
                    "id": r[0],
                    "session_id": session_id,
                    "recipient_name": name or None,
                    "display_name": display_name,
                    "recipient_email": r[3],
                    "subject": r[4],
                    "filename": r[5],
                    "has_document": bool(r[6]),
                    "created_at": str(r[7]) if r[7] else None,
                }
            )
        return JSONResponse({"success": True, "proposals": proposals})
    except Exception as e:
        logger.error("tenant_proposals_error: %s", e)
        return JSONResponse({"success": True, "proposals": []})


@router.get("/api/tenant/proposals/{proposal_id}/download")
@router.get("/tenant/proposals/{proposal_id}/download")
async def tenant_proposal_download(proposal_id: int, request: Request):
    """Download the .docx for a sent proposal."""
    try:
        tenant_id = _get_tenant_id(request)
        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                """
                SELECT filename, docx_data
                FROM proposals
                WHERE id = %s AND tenant_id = %s
                """,
                (proposal_id, tenant_id),
            )
            row = cur.fetchone()
            cur.close()
        finally:
            release_connection(conn)

        if not row or not row[1]:
            raise HTTPException(status_code=404, detail="Proposal document not found")

        filename = (row[0] or f"Proposal_{proposal_id}.docx").replace('"', "")
        data = bytes(row[1])
        return Response(
            content=data,
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
            },
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error("tenant_proposal_download_error: %s", e)
        raise HTTPException(status_code=500, detail="Failed to download proposal")

@router.get("/admin/leads")
async def admin_leads(request: Request):
    """Dashboard leads endpoint."""
    auth_header = request.headers.get("Authorization", "")
    token = auth_header.replace("Bearer ", "").strip()
    if not token:
        token = request.cookies.get("frosty_token", "")
    tenant_id = "default"
    if token:
        try:
            payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
            tenant_id = payload.get("tenant_id", "default")
        except Exception:
            pass
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT name, email, phone, interest,
                   follow_up_sent, session_id, created_at
            FROM leads
            WHERE tenant_id = %s
            ORDER BY created_at DESC
        """,
            (tenant_id,),
        )
        rows = cur.fetchall()
        cur.close()
        leads = []
        for row in rows:
            leads.append(
                {
                    "name": row[0],
                    "email": row[1],
                    "phone": row[2],
                    "interest": row[3],
                    "message": row[3],
                    "follow_up_sent": row[4],
                    "session_id": row[5],
                    "created_at": str(row[6]) if row[6] else None,
                }
            )
        return JSONResponse({"leads": leads})
    except Exception as e:
        logger.error("admin_leads failed: %s", e)
        return JSONResponse({"leads": []})
    finally:
        if conn:
            release_connection(conn)


@router.get("/api/tenant/leads")
@router.get("/tenant/leads")
async def tenant_leads(request: Request):
    try:
        tenant_id = _get_tenant_id(request)
        from db_config import get_connection, release_connection

        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                """
                SELECT l.name, l.email, l.phone, l.interest, l.follow_up_sent,
                       l.session_id, l.created_at,
                       ss.conversation_summary,
                       l.score, l.category
                FROM leads l
                LEFT JOIN session_state ss
                  ON ss.session_id = l.session_id AND ss.tenant_id = l.tenant_id
                WHERE l.tenant_id = %s
                ORDER BY l.created_at DESC
                LIMIT 100
            """,
                (tenant_id,),
            )
            rows = cur.fetchall()
            cur.close()
        finally:
            release_connection(conn)

        leads = [
            {
                "name": r[0],
                "email": r[1],
                "phone": r[2],
                "interest": r[3],
                "summary": r[7] if r[7] else r[3],
                "follow_up_sent": r[4],
                "session_id": r[5],
                "created_at": r[6].isoformat() if hasattr(r[6], "isoformat") else str(r[6]),
                "score": r[8],
                "category": r[9],
            }
            for r in rows
        ]
        return JSONResponse({"success": True, "leads": leads})

    except Exception as e:
        logger.error(f"admin_leads_error: {e}")
        return JSONResponse({"success": True, "leads": []})


@router.get("/api/tenant/meetings")
@router.get("/tenant/meetings")
async def tenant_meetings(request: Request):
    """
    Fetch upcoming meetings directly from the authenticated Google Calendar API.
    Does not require local database syncing.
    """
    try:
        tenant_id = _get_tenant_id(request)
        from services.google_auth import get_calendar_service
        
        service = get_calendar_service(tenant_id)
        if not service:
            return JSONResponse({"success": True, "connected": False, "meetings": []})
        
        import datetime
        now = datetime.datetime.utcnow().isoformat() + 'Z'  # 'Z' indicates UTC time
        
        events_result = service.events().list(
            calendarId='primary', 
            timeMin=now,
            maxResults=15, 
            singleEvents=True,
            orderBy='startTime'
        ).execute()
        
        events = events_result.get('items', [])
        meetings = []
        
        for e in events:
            start = e.get('start', {}).get('dateTime') or e.get('start', {}).get('date')
            end = e.get('end', {}).get('dateTime') or e.get('end', {}).get('date')
            
            sess_id = e.get('extendedProperties', {}).get('private', {}).get('session_id', '')
            
            meetings.append({
                "id": e.get('id'),
                "title": e.get('summary', 'Untitled Meeting'),
                "description": e.get('description', ''),
                "join_url": e.get('hangoutLink') or e.get('htmlLink') or '',
                "start_time": start,
                "end_time": end,
                "is_meet": bool(e.get('hangoutLink')),
                "session_id": sess_id
            })
            
        return JSONResponse({"success": True, "connected": True, "meetings": meetings})
        
    except Exception as e:
        logger.error(f"tenant_meetings_error: {e}")
        return JSONResponse({"success": False, "error": str(e), "connected": False, "meetings": []})



@router.delete("/tenant/knowledge/{filename:path}")
async def tenant_delete_knowledge(request: Request, filename: str):
    try:
        tenant_id = _get_tenant_id(request)
        from urllib.parse import unquote

        filename = unquote(filename).strip()

        if not filename:
            return JSONResponse(
                {"success": False, "error": "Filename is required"}, status_code=400
            )

        from db_config import get_connection, release_connection

        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                "DELETE FROM knowledge_base_gemini WHERE tenant_id = %s AND source_url = %s",
                (tenant_id, filename),
            )
            deleted = cur.rowcount
            conn.commit()
            cur.close()
        finally:
            release_connection(conn)

        try:
            from utils.onboarding import mark_onboarding_step

            mark_onboarding_step(tenant_id, "knowledge_base")
        except Exception:
            # Never let onboarding side effects break upload success flow.
            pass

        return JSONResponse(
            {
                "success": True,
                "filename": filename,
                "chunks_deleted": deleted,
                "message": f"Deleted {filename}",
            }
        )
    except Exception as e:
        logger.error(f"tenant_delete_error: {e}", exc_info=True)
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


@router.get("/api/tenant/conversations")
@router.get("/tenant/conversations")
async def tenant_conversations(request: Request):
    try:
        tenant_id = _get_tenant_id(request)
        from db_config import get_connection, release_connection

        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                """
                SELECT session_id, role, content, created_at
                FROM conversation_memory
                WHERE tenant_id = %s
                ORDER BY created_at DESC
            """,
                (tenant_id,),
            )
            rows = cur.fetchall()
            
            cur.execute(
                """
                WITH usage_sum AS (
                    SELECT session_id, total_tokens as tokens, 0 as credits
                    FROM usage_logs
                    WHERE tenant_id = %s AND session_id IS NOT NULL AND session_id != ''
                    
                    UNION ALL
                    
                    SELECT session_id, tokens_used as tokens, ABS(credits) as credits
                    FROM credit_transactions
                    WHERE tenant_id = %s AND session_id IS NOT NULL AND session_id != ''
                )
                SELECT session_id, CAST(SUM(tokens) AS integer), CAST(SUM(credits) AS integer)
                FROM usage_sum
                GROUP BY session_id
                """,
                (tenant_id, tenant_id)
            )
            stats_rows = cur.fetchall()
            cur.close()
        finally:
            release_connection(conn)
            
        conversations = [
            {"session_id": r[0], "role": r[1], "content": r[2], "created_at": r[3].isoformat() if hasattr(r[3], "isoformat") else str(r[3])}
            for r in rows
        ]
        
        session_stats = {
            r[0]: {"tokens": r[1], "credits": r[2]}
            for r in stats_rows
        }
        
        return JSONResponse({"success": True, "conversations": conversations, "session_stats": session_stats})
    except Exception as e:
        logger.error(f"tenant_conv_error: {e}")
        return JSONResponse({"success": True, "conversations": [], "session_stats": {}})


@router.post("/tenant/conversations/{session_id}/summarize")
async def summarize_session_on_demand(request: Request, session_id: str):
    try:
        tenant_id = _get_tenant_id(request)
        from db_config import get_connection, release_connection
        conn = get_connection()
        try:
            cur = conn.cursor()
            # 1. Look for existing AI-generated summary from session_state
            cur.execute(
                """
                SELECT conversation_summary
                FROM session_state
                WHERE tenant_id = %s AND session_id = %s
                """,
                (tenant_id, session_id),
            )
            state_row = cur.fetchone()

            # 2. Fetch full history for rule-based extraction
            cur.execute(
                """
                SELECT role, content
                FROM conversation_memory
                WHERE tenant_id = %s AND session_id = %s
                ORDER BY created_at ASC
                """,
                (tenant_id, session_id),
            )
            rows = cur.fetchall()
        finally:
            cur.close()
            release_connection(conn)

        existing_ai_summary = state_row[0] if state_row and state_row[0] else None

        if existing_ai_summary:
            return JSONResponse({"success": True, "summary": existing_ai_summary})

        if not rows:
            return JSONResponse({"success": False, "error": "No history found."})

        # Cost-free rule-based extraction
        first_user = next((r[1] for r in rows if r[0] == 'user'), "No explicit user query in log.")
        # Truncate if long
        if len(first_user) > 200:
            first_user = first_user[:200] + "..."

        last_bot = next((r[1] for r in reversed(rows) if r[0] == 'assistant'), "No assistant response yet.")
        if len(last_bot) > 200:
            last_bot = last_bot[:200] + "..."
            
        rules_based_summary = (
            f"Total interactions: {len(rows)} messages\n\n"
            f"User's Primary Request:\n{first_user}\n\n"
            f"Assistant's Final Output:\n{last_bot}"
        )

        return JSONResponse({"success": True, "summary": rules_based_summary})

    except Exception as e:
        logger.error(f"tenant_summarize_error: {e}")
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


@router.post("/tenant/api-key/regenerate")
async def tenant_regenerate_api_key(request: Request):
    try:
        tenant_id = _get_tenant_id(request)
        new_key = f"frosty_{tenant_id[:8]}_{secrets.token_urlsafe(24)}"
        from db_config import get_connection, release_connection

        conn = get_connection()
        old_key = None
        try:
            cur = conn.cursor()
            cur.execute(
                "SELECT api_key FROM tenants WHERE tenant_id = %s",
                (tenant_id,),
            )
            old_row = cur.fetchone()
            old_key = old_row[0] if old_row else None
            cur.execute(
                "UPDATE tenants SET api_key = %s WHERE tenant_id = %s",
                (new_key, tenant_id),
            )
            conn.commit()
            cur.close()
        finally:
            release_connection(conn)

        # Invalidate bot-api Redis caches keyed by API key / tenant.
        try:
            import redis as _redis

            _rc = _redis.Redis(
                host=settings.REDIS_HOST,
                port=int(settings.REDIS_PORT),
                password=settings.REDIS_PASSWORD or None,
                db=0,
                decode_responses=True,
            )
            if old_key:
                _rc.delete(f"bot_config:{old_key}")
            _rc.delete(f"bot_config:{new_key}")
            _rc.delete(f"feature_gate:{tenant_id}")
            _rc.delete(f"bot_config:{tenant_id}")
        except Exception:
            pass

        return {"success": True, "api_key": new_key}
    except Exception as e:
        logger.error(f"regen_key_error: {e}")
        raise HTTPException(status_code=500, detail="Failed to regenerate key")


@router.get("/tenant/knowledge")
async def tenant_knowledge_list(request: Request):
    try:
        tenant_id = _get_tenant_id(request)
        from db_config import get_connection, release_connection

        conn = get_connection()
        try:
            cur = conn.cursor()
            # Query files and scraped URLs from knowledge_base_gemini
            cur.execute(
                """
                SELECT 
                    source_url,
                    MAX(category) as category,
                    MAX(page_type) as page_type,
                    MAX(scrape_job_id) as scrape_job_id,
                    MAX(created_at) AS upload_date
                FROM knowledge_base_gemini
                WHERE tenant_id = %s AND source_url IS NOT NULL
                GROUP BY source_url
                ORDER BY upload_date DESC
            """,
                (tenant_id,),
            )
            rows = cur.fetchall()
            col_names = [desc[0] for desc in cur.description]
            cur.close()
        finally:
            release_connection(conn)

        docs = []
        for r in rows:
            row_dict = dict(zip(col_names, r))
            is_file = row_dict.get("page_type") == 'file'
            docs.append(
                {
                    "id": str(row_dict.get("source_url")),
                    "filename": row_dict.get("source_url", ""),
                    "category": row_dict.get("category", "") if is_file else "scraped",
                    "scrape_job_id": None if is_file else row_dict.get("scrape_job_id"),
                    "upload_date": row_dict["upload_date"].strftime("%Y-%m-%d %H:%M")
                    if row_dict.get("upload_date")
                    else "Unknown",
                }
            )
        return JSONResponse({"success": True, "documents": docs})
    except Exception as e:
        logger.error(f"tenant_knowledge_error: {e}")
        return JSONResponse({"success": False, "error": str(e), "documents": []})


@router.post("/tenant/knowledge/upload")
async def tenant_knowledge_upload(
    request: Request, file: UploadFile = File(...), category: str = Form("general")
):
    logger.info(f"upload_hit filename={file.filename if file else 'NO FILE'}")
    print(f"[UPLOAD DEBUG] Request received, headers={dict(request.headers)}")
    try:
        tenant_id = _get_tenant_id(request)

        # Guard: reject files over 10MB before doing any work
        MAX_FILE_SIZE = 10 * 1024 * 1024  # 10MB
        content_bytes = await file.read()
        if len(content_bytes) > MAX_FILE_SIZE:
            return JSONResponse(
                {"success": False, "error": "File too large. Maximum size is 10MB."},
                status_code=400,
            )

        filename = file.filename
        ext = os.path.splitext(filename)[1].lower()

        ALLOWED_EXTENSIONS = {".pdf", ".txt", ".md"}
        if ext not in ALLOWED_EXTENSIONS:
            return JSONResponse(
                {
                    "success": False,
                    "error": f"Unsupported file type '{ext}'. Only PDF, TXT, and MD files are allowed.",
                },
                status_code=400,
            )

        # Parse text from file
        if ext == ".pdf":
            text = ""
            try:
                import fitz

                doc = fitz.open(stream=content_bytes, filetype="pdf")
                for page in doc:
                    page_text = page.get_text()
                    if page_text:
                        text += page_text + "\n"
                doc.close()
            except ImportError:
                try:
                    import pypdf
                    import io

                    reader = pypdf.PdfReader(io.BytesIO(content_bytes))
                    for page in reader.pages:
                        extracted = page.extract_text()
                        if extracted:
                            text += extracted + "\n"
                except ImportError:
                    return JSONResponse(
                        {
                            "success": False,
                            "error": "PDF support not installed on server (requires PyMuPDF or pypdf).",
                        },
                        status_code=500,
                    )

            except Exception as e:
                return JSONResponse(
                    {"success": False, "error": f"Failed to parse PDF: {str(e)}"},
                    status_code=400,
                )

            if not text.strip():
                return JSONResponse(
                    {
                        "success": False,
                        "error": "PDF has no extractable text. Try a text-based PDF.",
                    },
                    status_code=400,
                )
        else:
            # Plain text / TXT
            try:
                text = content_bytes.decode("utf-8")
            except UnicodeDecodeError:
                try:
                    text = content_bytes.decode("latin-1")
                except Exception:
                    return JSONResponse(
                        {"success": False, "error": "Cannot decode file encoding"},
                        status_code=400,
                    )

        # Chunk the text
        chunk_size = 800
        overlap = 100
        chunks = []
        start = 0
        while start < len(text):
            end = min(start + chunk_size, len(text))
            chunk = sanitize_text(text[start:end].strip())
            if len(chunk) > 20:  # Skip tiny chunks
                chunks.append(chunk)
            start += chunk_size - overlap

        if not chunks:
            return JSONResponse(
                {"success": False, "error": "No text content found in file"},
                status_code=400,
            )

        from db_config import get_connection, release_connection
        from psycopg2.extras import execute_values
        from services.llm_client import get_genai_client
        import uuid

        # Vertex Express: get_genai_client() → genai.Client(vertexai=True, api_key=...)
        gemini_client = get_genai_client()

        # Generate embeddings using Gemini, fall back to None on error
        rows_to_insert = []
        for i, chunk in enumerate(chunks):
            try:
                from google.genai import types as genai_types
                response = gemini_client.models.embed_content(
                    model="gemini-embedding-001",
                    contents=chunk,
                    config=genai_types.EmbedContentConfig(output_dimensionality=768),
                )
                embedding = response.embeddings[0].values
                rows_to_insert.append(
                    (str(uuid.uuid4()), tenant_id, chunk, category, filename, embedding)
                )
            except Exception as embed_err:
                logger.warning(f"embedding_failed for chunk {i}: {embed_err}")
                rows_to_insert.append(
                    (str(uuid.uuid4()), tenant_id, chunk, category, filename, None)
                )

        conn = get_connection()
        try:
            cur = conn.cursor()
            clean_rows = [
                (r[0], r[1], sanitize_text(r[2]), r[3], r[4], r[5]) for r in rows_to_insert
            ]
            execute_values(
                cur,
                """
                    INSERT INTO knowledge_base_gemini
                    (id, tenant_id, chunk_text, category, source_url, page_type, embedding, created_at)
                    VALUES %s
                """,
                clean_rows,
                template="(%s, %s, %s, %s, %s, 'file', %s::vector, NOW())",
            )
            conn.commit()
            cur.close()
        finally:
            release_connection(conn)

        try:
            from services.redis_client import get_redis_client
            rc = get_redis_client()
            if rc:
                rc.delete(f"rag_empty:{tenant_id}")
        except Exception:
            pass

        return JSONResponse(
            {
                "success": True,
                "filename": filename,
                "chunks": len(chunks),
                "message": f'"{filename}" uploaded and indexed',
            }
        )

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"upload_error: {e}", exc_info=True)
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


