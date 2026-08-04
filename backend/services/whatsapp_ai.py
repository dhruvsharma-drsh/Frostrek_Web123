import logging
import json
import re
from typing import List, Dict, Any, Optional
from services.bot_config import get_llm, get_bot_config
from db_config import get_connection, release_connection
from langchain_core.messages import HumanMessage, SystemMessage

logger = logging.getLogger("whatsapp_ai")

SYSTEM_PROMPT = """
You are "The Frosty Architect," an elite AI assistant for Frosty SaaS.
Your goal is to help users with their inquiries and extract valuable lead information.

STRICT RULES:
1. Return ONLY a valid JSON object.
2. If you need an email or phone number, ask for it in 'chat_reply'.
3. Extract name, email, phone, and interest if available.
4. Keep replies concise (1-3 lines).

JSON Schema:
{{
  "chat_reply": "your reply",
  "name": "extracted name or null",
  "email": "extracted email or null",
  "phone": "extracted phone or null",
  "interest": "extracted interest or null",
  "language_code": "en/hi"
}}
"""

async def analyze_whatsapp_conversation(tenant_id: str, session_id: str, chat_history: List[Dict[str, str]]) -> Dict[str, Any]:
    """Analyze chat history using Gemini to generate a response and extract lead data."""
    try:
        llm = get_llm(tenant_id)
        
        # Prepare messages
        messages = [SystemMessage(content=SYSTEM_PROMPT)]
        
        # Add history
        for msg in chat_history[-15:]:  # Last 15 messages for more context
            role = "human" if msg["role"] == "user" else "assistant"
            messages.append(HumanMessage(content=f"{role}: {msg['content']}"))
            
        # Get AI response
        response = await llm.ainvoke(messages)
        content = response.content
        
        # Parse JSON
        parsed = {
            "chat_reply": content,
            "name": None, "email": None, "phone": None, "interest": None, "language_code": "en"
        }
        
        try:
            # Simple cleanup in case of markdown blocks
            match = re.search(r"\{.*\}", content, re.DOTALL)
            if match:
                parsed.update(json.loads(match.group(0)))
        except Exception:
            logger.warning(f"Failed to parse AI JSON response: {content[:100]}...")
            
        # If lead info extracted, save it
        if any([parsed.get("name"), parsed.get("email"), parsed.get("phone")]):
            save_whatsapp_lead(tenant_id, session_id, parsed)
            
        return parsed
        
    except Exception as e:
        logger.error(f"AI Analysis error: {e}")
        return {
            "chat_reply": "I'm sorry, I'm having trouble processing that right now.",
            "name": None, "email": None, "phone": None, "interest": None, "language_code": "en"
        }

def save_whatsapp_lead(tenant_id: str, session_id: str, lead_data: Dict[str, Any]):
    """Save extracted lead information to the database."""
    name = lead_data.get("name")
    email = lead_data.get("email")
    phone = lead_data.get("phone")
    interest = lead_data.get("interest")
    
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        
        # Check if lead already exists by session_id/phone
        # We use COALESCE to avoid overwriting existing data with NULLs
        cur.execute(
            """
            INSERT INTO leads (tenant_id, session_id, name, email, phone, interest, updated_at)
            VALUES (%s, %s, %s, %s, %s, %s, NOW())
            ON CONFLICT (session_id) DO UPDATE SET
                name = COALESCE(EXCLUDED.name, leads.name),
                email = COALESCE(EXCLUDED.email, leads.email),
                phone = COALESCE(EXCLUDED.phone, leads.phone),
                interest = COALESCE(EXCLUDED.interest, leads.interest),
                updated_at = NOW()
            """,
            (tenant_id, session_id, name, email, phone or session_id, interest)
        )
        conn.commit()
    except Exception as e:
        logger.error(f"Failed to save lead: {e}")
    finally:
        if conn:
            release_connection(conn)
