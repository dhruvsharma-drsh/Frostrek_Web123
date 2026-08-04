from langchain_google_genai import ChatGoogleGenerativeAI
from config import settings

def _get_social_bot_llm(model: str, temperature: float) -> ChatGoogleGenerativeAI:
    extra_kwargs = {
        "vertexai": True,
        "project": settings.VERTEX_PROJECT_ID,
        "location": settings.VERTEX_LOCATION,
        "api_key": settings.VERTEX_API_KEY,
    }

    return ChatGoogleGenerativeAI(
        model=model,
        temperature=temperature,
        convert_system_message_to_human=True,
        **extra_kwargs
    )
