"""
Conversation summarization module.

Generates intelligent summaries of long conversations,
stores them in the updated session_store table, and passes them to
the LangGraph nodes to save context tokens.

Uses the tenant-aware await get_llm() helper so the summarizer
automatically follows the same provider (OpenAI / Gemini)
configured for the tenant — no more hardcoded ChatOpenAI.
"""

from typing import List, Dict

from langchain_core.messages import SystemMessage, HumanMessage

from config import settings
from logger_config import logger
from session_store import get_conversation_summary as _store_get_summary
from session_store import update_conversation_summary, get_unsummarized_history
import session_store as _session_store
from db_config import get_bg_connection, release_bg_connection

# ---- Backward Compatibility Wrapper ----

def get_conversation_summary(session_id: str, tenant_id: str = "default") -> str:
    """Retrieve the stored conversation summary string for a session. (Backward compatibility for tools)"""
    return _store_get_summary(session_id, tenant_id).get("summary", "")


# ---- Summarization logic ----

async def summarize_conversation(history: List[Dict[str, str]], previous_summary: str = "", tenant_id: str = "default") -> str:
    """
    Summarize a conversation using the tenant's configured LLM.
    Falls back gracefully if the primary provider is unavailable.
    Preserves important facts, user preferences, and pending tasks.
    """
    if not history:
        return previous_summary or ""

    try:
        from services.bot_config import get_llm
        llm = await get_llm(tenant_id=tenant_id, temperature=0.3, max_tokens=500)

        messages = [
            SystemMessage(content=(
                "Summarize this conversation efficiently. Incorporate the previous summary (if given) "
                "with the new messages into a single cohesive, up-to-date summary paragraph. "
                "Preserve important facts like the user's name, email, intent, user preferences, pending tasks, and any commitments made. "
                "Return ONLY the summary text. No JSON. No markdown fences."
            ))
        ]

        if previous_summary:
            messages.append(SystemMessage(content=f"Previous summary:\n{previous_summary}"))

        for msg in history:
            role_label = "User" if msg.get("role") == "user" else "Assistant"
            messages.append(HumanMessage(content=f"{role_label}: {msg.get('content')}"))

        response = await llm.ainvoke(messages)
        content = getattr(response, "content", "") or ""
        new_summary = ""
        if isinstance(content, str):
            new_summary = content
        elif isinstance(content, list):
            for part in content:
                if isinstance(part, str):
                    new_summary += part
                elif isinstance(part, dict) and "text" in part:
                    new_summary += part["text"]
        else:
            new_summary = str(content)
        
        return new_summary.strip()

    except Exception as e:
        logger.error("summarize_conversation failed: %s", e)
        return previous_summary or ""


async def trigger_summarization_task(session_id: str, tenant_id: str = "default") -> None:
    """
    Check if unsummarized history exceeds 5 messages. If so:
    1. Generate a new summary combining the old summary + 5 new messages
    2. Store it in session_state table via session_store
    3. Update the last_summarized_msg_id so those 5 messages aren't summarized again.

    All DB calls route through the dedicated background pool (max=3) so
    summarization cannot starve the main request pool (max=10).
    """
    if not session_id:
        return


    try:
        # Get current state
        state = _store_get_summary(session_id, tenant_id)
        previous_summary = state.get("summary", "")
        last_id = state.get("last_id", 0)

        # Get only the newly added, unsummarized messages
        unsummarized = get_unsummarized_history(session_id, last_id, tenant_id=tenant_id)

        # Trigger summarization every 5 raw messages
        if len(unsummarized) >= 5:
            logger.info("triggering_summarization session=%s new_msgs=%s", session_id, len(unsummarized))
            
            # Identify the new threshold ID, which is the ID of the last message we are summarizing right now
            new_last_id = unsummarized[-1]["id"]
            
            # Generate new combined master summary
            new_summary = await summarize_conversation(unsummarized, previous_summary, tenant_id=tenant_id)

            # Save the new state back to the DB cleanly
            if new_summary:
                update_conversation_summary(
                    session_id=session_id, 
                    new_summary=new_summary, 
                    last_id=new_last_id, 
                    tenant_id=tenant_id
                )
                logger.info("conversation_summary_updated session=%s updated_last_id=%s length=%s", session_id, new_last_id, len(new_summary))
    except RuntimeError as e:
        if "Event loop is closed" in str(e):
            logger.debug("trigger_summarization_task aborted (Event loop closed during reload/shutdown)")
        else:
            logger.error("trigger_summarization_task failed: %s", e, exc_info=True)
    except Exception as e:
        logger.error("trigger_summarization_task failed for session %s: %s", session_id, e)
