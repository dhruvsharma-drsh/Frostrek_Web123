# WhatsApp Webhook Target Rules

**Preferred Meta callback (production):**

```text
https://<host>/bot/whatsapp/webhook
```

This routes to the **bot engine** (`frosty-langgraph`), which:

1. Resolves tenant by Meta `phone_number_id`
2. Logs inbound to `whatsapp_log`
3. Notifies the dashboard WebSocket
4. Checks `session_state.bot_paused` (HUMAN handoff)
5. Runs AI **only** when not paused
6. Re-checks pause before sending

**Do not** point Meta’s primary webhook at:

- A separate Node bot that ignores `bot_paused`
- Backend-only handlers that skip the pause gate (unless they fully implement the same checks)

Alternate backend path (`/webhook/...`) may exist for legacy setups; prefer `/bot/whatsapp/webhook`.

Verify token must match `WHATSAPP_VERIFY_TOKEN` on the bot service.
Subscribe webhook field: **`messages`**.

See also: `docs/WHATSAPP_HANDOFF_IMPLEMENTATION.md`.
