from routes.chat import router as chat_router
from routes.chat_stream import router as chat_stream_router
from routes.websocket import router as websocket_router
from routes.whatsapp import router as whatsapp_router
from routes.instagram import router as instagram_router
from routes.compliance import router as compliance_router

__all__ = [
    "chat_router",
    "chat_stream_router",
    "websocket_router",
    "whatsapp_router",
    "instagram_router",
    "compliance_router",
]
