"""
LLM proxy — Gemini / Vertex only (OpenAI removed).
"""
from typing import Dict, List

from dotenv import load_dotenv

load_dotenv()

DEFAULT_MODEL = "gemini-3.5-flash"


def _gemini_generate(messages: List[Dict[str, str]], model: str) -> Dict:
    from services.llm_client import get_genai_client, is_llm_configured, resolve_vertex_model

    if not is_llm_configured():
        return {
            "reply": "I'm sorry, I'm having trouble responding right now. Please try again.",
            "tokens_used": 0,
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "model": model,
            "success": False,
            "error": "Vertex AI is not configured",
        }

    try:
        client = get_genai_client()
        model = resolve_vertex_model(model or DEFAULT_MODEL)
        if not str(model).lower().startswith("gemini"):
            model = DEFAULT_MODEL

        prompt_lines = []
        for m in messages:
            role = m.get("role", "user")
            content = m.get("content", "")
            prompt_lines.append(f"{role}: {content}")
        prompt = "\n".join(prompt_lines)

        resp = client.models.generate_content(
            model=model,
            contents=prompt,
        )
        reply = resp.text or ""

        return {
            "reply": reply,
            "tokens_used": 0,
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "model": model,
            "success": True,
            "error": None,
        }
    except Exception as e:
        return {
            "reply": "I'm sorry, I'm having trouble responding right now. Please try again.",
            "tokens_used": 0,
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "model": model,
            "success": False,
            "error": str(e),
        }


async def proxy_llm(
    tenant_id: str,
    messages: List[Dict[str, str]],
    model: str = DEFAULT_MODEL,
) -> Dict:
    try:
        # Legacy OpenAI model ids → Gemini default
        m = (model or DEFAULT_MODEL).strip()
        if not m.lower().startswith("gemini"):
            m = DEFAULT_MODEL
        return _gemini_generate(messages, m)
    except Exception as e:
        return {
            "reply": "I'm sorry, I'm having trouble responding right now. Please try again.",
            "tokens_used": 0,
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "model": model,
            "success": False,
            "error": str(e),
        }
