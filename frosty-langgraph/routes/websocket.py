import urllib.parse
import websockets
import asyncio
from fastapi import APIRouter, WebSocket, WebSocketDisconnect, HTTPException, Header
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from starlette.websockets import WebSocketState
from logger_config import logger
from config import settings
from routes.helpers import BACKEND_URL

router = APIRouter()


async def _safe_ws_close(ws: WebSocket, code: int = 1000) -> None:
    """Close only if still connected — avoids RuntimeError after client already left."""
    try:
        if ws.client_state == WebSocketState.CONNECTED:
            await ws.close(code=code)
    except Exception:
        pass


def _build_backend_ws_candidates(session_id: str) -> list[str]:
    base = (BACKEND_URL or "http://127.0.0.1:8000").strip()
    try:
        parsed = urllib.parse.urlparse(base)
        scheme = "wss" if parsed.scheme == "https" else "ws"
        netloc = parsed.netloc or "127.0.0.1:8000"
        base_path = (parsed.path or "").rstrip("/")
        sid = urllib.parse.quote(session_id, safe="")

        candidates = []
        if base_path:
            candidates.append(f"{scheme}://{netloc}{base_path}/ws/chat/{sid}")
            if base_path.endswith("/api"):
                candidates.append(f"{scheme}://{netloc}/ws/chat/{sid}")
        else:
            candidates.append(f"{scheme}://{netloc}/ws/chat/{sid}")

        # Always try local backend last so a bad/remote BACKEND_URL does not brick chat.
        local = f"ws://127.0.0.1:8000/ws/chat/{sid}"
        if local not in candidates:
            candidates.append(local)

        dedup: list[str] = []
        for item in candidates:
            if item and item not in dedup:
                dedup.append(item)
        return dedup
    except Exception:
        return [f"ws://127.0.0.1:8000/ws/chat/{urllib.parse.quote(session_id, safe='')}"]


@router.websocket("/ws/voice-call/{session_id}")
async def voice_call_endpoint(session_id: str, ws: WebSocket):
    """Full-duplex voice conversation via Gemini 2.0 Live S2S."""
    from voice_call import handle_voice_call
    await ws.accept()
    await handle_voice_call(ws, session_id, ws.app)


@router.websocket("/ws/chat/{session_id}")
async def websocket_chat_compat(session_id: str, ws: WebSocket):
    """
    Compatibility bridge: some stale widget clients still connect to langgraph
    for /ws/chat. Proxy them to backend /ws/chat so live human-chat still works.
    """
    await ws.accept()

    candidates = _build_backend_ws_candidates(session_id)
    backend_socket = None
    last_err = None

    for target in candidates:
        try:
            backend_socket = await websockets.connect(
                target,
                open_timeout=8,
                ping_interval=20,
                ping_timeout=20,
                close_timeout=5,
            )
            logger.info("ws_chat_compat_connected target=%s session_id=%s", target, session_id)
            break
        except Exception as exc:
            last_err = exc
            logger.warning(
                "ws_chat_compat_target_failed target=%s session_id=%s err=%s",
                target,
                session_id,
                exc,
            )

    if backend_socket is None:
        logger.warning(
            "ws_chat_compat_connect_failed session_id=%s candidates=%s err=%s",
            session_id,
            candidates,
            last_err,
        )
        try:
            if ws.client_state == WebSocketState.CONNECTED:
                pass
        except Exception:
            pass
        await _safe_ws_close(ws, code=1011)
        return

    async def client_to_backend():
        while True:
            message = await ws.receive_text()
            await backend_socket.send(message)

    async def backend_to_client():
        while True:
            message = await backend_socket.recv()
            if isinstance(message, bytes):
                message = message.decode("utf-8", errors="replace")
            await ws.send_text(str(message))

    t1 = asyncio.create_task(client_to_backend())
    t2 = asyncio.create_task(backend_to_client())

    try:
        done, pending = await asyncio.wait({t1, t2}, return_when=asyncio.FIRST_EXCEPTION)
        for task in pending:
            task.cancel()
        for task in done:
            if task.exception():
                raise task.exception()
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        logger.warning("ws_chat_compat_proxy_error session_id=%s err=%s", session_id, exc)
    finally:
        for task in (t1, t2):
            if not task.done():
                task.cancel()
        try:
            await backend_socket.close()
        except Exception:
            pass
        await _safe_ws_close(ws)


class _TTSStreamRequest(BaseModel):
    text: str
    voice: str = "aura-asteria-en"


@router.post("/tts/stream")
async def tts_stream_endpoint(
    body: _TTSStreamRequest,
    x_api_key: str = Header(None),
):
    """Stream TTS audio chunks as audio/mpeg to the client."""
    text = (body.text or "").strip()[:1000]
    if not text:
        raise HTTPException(status_code=422, detail="text is required")

    from tools.tts_tool import stream_tts_chunks

    return StreamingResponse(
        stream_tts_chunks(text, voice=body.voice),
        media_type="audio/mpeg",
        headers={
            "X-Accel-Buffering": "no",
            "Cache-Control": "no-cache",
        },
    )
