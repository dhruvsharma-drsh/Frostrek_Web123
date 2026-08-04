from __future__ import annotations

from fastapi import WebSocket


class WebSocketManager:
    def __init__(self) -> None:
        self.admin_connections: dict[str, list[WebSocket]] = {}
        self.user_connections: dict[str, list[WebSocket]] = {}

    async def connect_admin(self, tenant_id: str, ws: WebSocket) -> None:
        if tenant_id not in self.admin_connections:
            self.admin_connections[tenant_id] = []
        self.admin_connections[tenant_id].append(ws)

    async def disconnect_admin(self, tenant_id: str, ws: WebSocket) -> None:
        if tenant_id in self.admin_connections:
            if ws in self.admin_connections[tenant_id]:
                self.admin_connections[tenant_id].remove(ws)
            if not self.admin_connections[tenant_id]:
                self.admin_connections.pop(tenant_id, None)

    async def connect_user(self, session_id: str, ws: WebSocket) -> None:
        if session_id not in self.user_connections:
            self.user_connections[session_id] = []
        self.user_connections[session_id].append(ws)

    async def disconnect_user(self, session_id: str, ws: WebSocket) -> None:
        if session_id in self.user_connections:
            if ws in self.user_connections[session_id]:
                self.user_connections[session_id].remove(ws)
            if not self.user_connections[session_id]:
                self.user_connections.pop(session_id, None)

    async def send_to_user(self, session_id: str, message: dict) -> None:
        if session_id not in self.user_connections:
            return
        dead = []
        for ws in self.user_connections[session_id]:
            try:
                await ws.send_json(message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            await self.disconnect_user(session_id, ws)

    async def send_to_admin(self, tenant_id: str, message: dict) -> None:
        if tenant_id not in self.admin_connections:
            return
        dead = []
        for ws in self.admin_connections[tenant_id]:
            try:
                await ws.send_json(message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            await self.disconnect_admin(tenant_id, ws)


ws_manager = WebSocketManager()
