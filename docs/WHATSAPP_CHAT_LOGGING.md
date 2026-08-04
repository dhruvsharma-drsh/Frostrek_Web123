# WhatsApp Chat Logging (tenant-isolated)

## Source of truth
Table: `whatsapp_log`

| Column | Rule |
|--------|------|
| `tenant_id` | Always set — never query without it |
| `from_number` | **Always customer phone** (inbound and outbound) |
| `direction` | `inbound` \| `outbound` |
| `sender_type` | `user` \| `bot` \| `human` \| `system` |
| `message_id` | Meta id when present — deduped per tenant |
| `status` | `received` / `sent` / `failed` |

## Flow
1. Meta → `frosty-langgraph` `POST /whatsapp/webhook`
2. Resolve tenant by `phone_number_id`
3. **Log inbound immediately** (before channel-off / pause / AI)
4. If `bot_paused` → stop (human owns thread); inbound already saved
5. Else AI reply → `send_whatsapp_message` → log outbound `sender_type=bot`
6. Dashboard human reply → `/tenant/whatsapp/send-message` → log `sender_type=human` + force pause

## Dashboard
- Sessions: `GET /tenant/whatsapp/sessions?limit=50`
- Thread: `GET /tenant/whatsapp/conversations?session_id=<phone>&limit=100`

## Migration
Apply `migrations/20260717_whatsapp_log_completeness.sql` (also auto-applied via `db_config` startup ALTERs/indexes).

## Concurrency notes
- Every SELECT/INSERT is scoped by `tenant_id`
- Inbound log uses `asyncio.to_thread` so the event loop stays free
- Duplicate Meta retries skipped when `message_id` already exists for that tenant
