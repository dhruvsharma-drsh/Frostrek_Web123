# WhatsApp Feature & Human Handoff — Implementation Document

**Source project:** Frosty-Saas  
**Purpose:** Rebuild WhatsApp Cloud messaging, inbox, and human handoff in another project.

---

## 1. Goal

Build a multi-tenant WhatsApp Business system that supports:

1. Inbound messages from Meta → bot
2. AI auto-replies (AI mode)
3. Human handoff (counsellor takes over; AI stops)
4. Dashboard inbox (history, AI/Human toggle, send replies)
5. 24-hour messaging window (free text inside; template outside)
6. Optional website → WhatsApp context bridge

---

## 2. Architecture

```
WhatsApp User
     │
     ▼
Meta Cloud API
     │  webhook POST
     ▼
┌────────────────────────────────────────┐
│  Bot Engine (preferred inbound)        │
│  GET/POST /whatsapp/webhook            │
│  • resolve tenant by phone_number_id   │
│  • log inbound                         │
│  • if bot_paused → STOP (no AI)        │
│  • else AI → send via Graph API        │
└─────────────────┬──────────────────────┘
                  │ notify dashboard
                  ▼
┌────────────────────────────────────────┐
│  Backend API                           │
│  /tenant/whatsapp/*                    │
│  • toggle AI/Human (bot_paused)        │
│  • counsellor send-message             │
│  • conversations / sessions            │
│  • WebSocket to admin UI               │
└─────────────────┬──────────────────────┘
                  ▼
┌────────────────────────────────────────┐
│  Dashboard (WhatsApp tab)              │
│  history · AI/Human toggle · composer  │
└────────────────────────────────────────┘
```

**Critical rule:** Point Meta’s webhook at the **bot engine** that checks `bot_paused`. Do not point inbound Meta webhooks at a separate Node bot that ignores handoff state.

---

## 3. Data Model

### 3.1 `whatsapp_credentials`

| Column | Purpose |
|--------|---------|
| `tenant_id` (PK) | Owner tenant |
| `whatsapp_access_token` | Meta access token |
| `whatsapp_phone_number_id` | Meta Phone Number ID (tenant lookup key) |
| `whatsapp_business_account_id` | WABA ID |
| `display_phone_number` | Optional display number |
| `is_active` | Only one active tenant per phone_number_id |
| `created_at` / `updated_at` | Audit |

### 3.2 `whatsapp_log` (inbox source of truth)

| Column | Purpose |
|--------|---------|
| `id` | Primary key |
| `tenant_id` | Tenant scope |
| `from_number` | **Always customer phone** (inbound + outbound) |
| `to_number` | Often Meta phone_number_id on inbound |
| `direction` | `inbound` \| `outbound` |
| `message_body` | Message text |
| `message_id` | Meta wamid |
| `status` | received / sent / failed |
| `created_at` | Timestamp + 24h window input |

Indexes:

- `(tenant_id, from_number, direction, created_at DESC)`
- `(tenant_id, created_at DESC)`

### 3.3 `session_state` (handoff flag)

| Column | Purpose |
|--------|---------|
| `session_id` (PK) | Canonical: `{tenant_id}--whatsapp--{phone}` |
| `tenant_id` | Tenant |
| `bot_paused` | `TRUE` = HUMAN mode (AI must not reply) |
| `state_data` | Optional AI/session blob |
| `updated_at` | |

### 3.4 `whatsapp_session_bridge` (website → WA)

| Column | Purpose |
|--------|---------|
| `wa_session_id` (PK) | `{tenant_id}--whatsapp--{phone}` |
| `website_session_id` | Prior website chat id |
| `tenant_id` | Tenant |
| `user_phone` | Normalized phone |
| `created_at` | |

### 3.5 `bot_config` (channel enablement)

- `enabled_channels` must include `'whatsapp'`
- Optional mirrors: `whatsapp_phone_number_id`, `whatsapp_waba_id`, `whatsapp_number`

---

## 4. Core Design Rules

### 4.1 Phone normalization

Always normalize before log / pause / 24h / session id:

- Keep digits only
- Indian 10-digit mobile → prefix `91`
- Use the same helper everywhere

Mismatch causes split history and broken HUMAN mode.

### 4.2 Canonical WhatsApp session id

```
{tenant_id}--whatsapp--{normalized_phone}
```

Do not rely only on phone-only `session_state` rows.

### 4.3 One Meta phone_number_id → one active tenant

On credential save:

1. Upsert credentials for current tenant
2. Set `is_active = FALSE` for other tenants with same phone_number_id

### 4.4 No runtime DDL on hot paths

Never run `ALTER TABLE` inside webhook or toggle handlers. Apply schema at deploy time only.

---

## 5. Implementation Phases

### Phase 1 — Foundations
1. Create tables
2. Credential save/sync API
3. Graph API send helper (text + template)
4. Log every send/receive into `whatsapp_log`

### Phase 2 — Webhook
5. `GET /whatsapp/webhook` Meta verification
6. `POST /whatsapp/webhook` parse → resolve tenant → log inbound → 200
7. Background AI reply → send → log outbound

### Phase 3 — Handoff
8. `POST /tenant/whatsapp/toggle-bot` sets `bot_paused`
9. Before AI: skip if handoff active
10. Re-check pause immediately before send

### Phase 4 — Dashboard
11. Sessions + conversations from `whatsapp_log`
12. Counsellor send-message (forces HUMAN)
13. WebSocket notify + optional 15s poll

### Phase 5 — Production polish
14. 24h window + approved template
15. Website → WA bridge (summary only)
16. Nginx route `/bot/whatsapp/webhook` → bot engine

---

## 6. Sequence Flows

### 6.1 Inbound AI reply

```mermaid
sequenceDiagram
  participant U as User
  participant M as Meta
  participant B as Bot Webhook
  participant DB as DB
  participant D as Dashboard

  U->>M: message
  M->>B: POST webhook
  B->>DB: tenant by phone_number_id
  B->>DB: log inbound
  B->>D: notify (WS)
  B->>DB: bot_paused?
  alt HUMAN
    B-->>M: 200 (no AI)
  else AI
    B->>B: run AI
    B->>DB: within 24h?
    B->>M: send text OR template
    B->>DB: log outbound
    B->>D: notify (WS)
  end
```

### 6.2 Human handoff

1. Counsellor sets HUMAN
2. Backend upserts `session_state.bot_paused = true` on canonical session
3. Optionally notify user on WhatsApp
4. Next inbound: webhook logs + notifies, **does not run AI**
5. Counsellor replies via dashboard send-message

### 6.3 Dashboard send

1. `POST /send-message` with phone + content
2. Send via Graph API
3. Log outbound
4. Force `bot_paused = true`
5. Push WebSocket update

---

## 7. API Contract

### Bot engine (inbound)

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/whatsapp/webhook` | Meta verify (`hub.mode`, `hub.verify_token`, `hub.challenge`) |
| POST | `/whatsapp/webhook` | Inbound messages |
| POST | `/whatsapp/handoff` | Optional website → WA |

### Backend dashboard

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/tenant/whatsapp/toggle-bot` | AI ↔ HUMAN |
| POST | `/tenant/whatsapp/send-message` | Counsellor reply |
| GET | `/tenant/whatsapp/sessions` | Chat list |
| GET | `/tenant/whatsapp/conversations` | Message history |
| POST | `/tenant/whatsapp/internal/notify-message` | Bot → admin WS |
| POST | `/tenant/whatsapp/auth/whatsapp/save` | Save credentials |

### WebSocket

| Path | Events |
|------|--------|
| `/ws/admin/{tenant_id}` | `new_message`, `bot_paused` |

---

## 8. Critical Logic

### 8.1 Tenant resolution

Prefer active credential for Meta `phone_number_id`, newest `updated_at` first.

### 8.2 Handoff check

Query `session_state` for:

- raw phone
- `{tenant}--whatsapp--{phone}`
- phone variants (with/without country code)

If any row has `bot_paused = TRUE` → skip AI.

### 8.3 Webhook processing order

1. Normalize phone  
2. Log inbound  
3. Notify dashboard  
4. If paused → return 200  
5. Else AI → re-check pause → send → log outbound  

### 8.4 24-hour window

Window open if last **inbound** for that customer phone is within 24 hours.

- Inside window → free-form text  
- Outside window → approved template  

---

## 9. Frontend Requirements (WhatsApp tab)

1. Session list (phone, last message, HUMAN badge)
2. Message thread from `whatsapp_log` only
3. AI / HUMAN toggle → `toggle-bot`
4. Composer only in HUMAN mode → `send-message`
5. Live updates via WebSocket; poll ~15s as backup
6. Deduplicate WS + poll messages
7. Do **not** merge website conversation memory into WA history

---

## 10. Meta Developer Console Setup

1. Create Meta App with WhatsApp product  
2. Link WABA + phone number  
3. Copy Phone Number ID + WABA ID  
4. Create System User token with messaging permissions  
5. Callback URL example: `https://your-domain.com/bot/whatsapp/webhook`  
6. Verify token = `WHATSAPP_VERIFY_TOKEN`  
7. Subscribe webhook field: **`messages`**  
8. Approve a template for outside-24h sends  
9. Save credentials to the correct tenant only  

---

## 11. Environment Variables

| Variable | Service | Purpose |
|----------|---------|---------|
| `WHATSAPP_VERIFY_TOKEN` | Bot + Backend | Webhook verification |
| `WHATSAPP_TEMPLATE_NAME` | Bot + Backend | Outside-24h template |
| `WHATSAPP_LANGUAGE_CODE` | Bot + Backend | Template language |
| `ENCRYPTION_KEY` | Bot + Backend | Encrypt/decrypt tenant WA tokens |
| `META_APP_ID` / `META_APP_SECRET` | Backend | Meta app OAuth |
| `BACKEND_URL` | Bot | Dashboard notify |
| `DATABASE_URL` | Bot + Backend | Shared Postgres |
| `JWT_SECRET` | Backend | Dashboard auth |

Per-tenant `whatsapp_access_token` / phone IDs come only from `whatsapp_credentials` (no env token fallbacks).

---

## 12. Nginx Routing

| Path | Upstream |
|------|----------|
| `/bot/` | Bot engine (preferred webhook) |
| `/api/` | Backend (dashboard + WS) |
| `/tenant` | Backend |
| `/webhook/` | Backend (alternate only) |

Preferred Meta callback:

`https://host/bot/whatsapp/webhook`

---

## 13. Known Pitfalls

| Pitfall | Effect | Fix |
|---------|--------|-----|
| Same phone_number_id on multiple tenants | AI replies, dashboard empty | One active tenant; deactivate others on save |
| Pause stored under wrong session id | HUMAN ignored | Use canonical `{tenant}--whatsapp--{phone}` + variants |
| Log before phone normalize | Split/missing history | Normalize first |
| Meta webhook → unrelated Node bot | HUMAN ignored | Point Meta at bot engine |
| Runtime `ALTER TABLE` | DB timeouts / 500s | Deploy-time migrations only |
| Always send templates | Bad UX | Template only outside 24h |
| Optimistic UI without DB persist | Messages vanish | Always write `whatsapp_log` |

---

## 14. Acceptance Test Checklist

- [ ] Meta verify challenge succeeds  
- [ ] User message gets AI reply on WhatsApp  
- [ ] Same message appears in dashboard history  
- [ ] HUMAN mode: next user message has **no AI reply**  
- [ ] User message still appears in dashboard  
- [ ] Counsellor send delivers and stays visible  
- [ ] Outside 24h uses template (or clear error)  
- [ ] Only one tenant owns the Meta phone id  

---

## 15. Frosty Reference Files

| Path | Role |
|------|------|
| `frosty-langgraph/bot_api.py` | Primary webhook + handoff gate |
| `frosty-langgraph/tools/whatsapp_tool.py` | Send, log, pause, bridge, 24h |
| `backend/routes/whatsapp_dashboard.py` | Toggle, send, history |
| `backend/services/whatsapp_service.py` | Graph send + credentials |
| `backend/services/whatsapp_session.py` | Canonical session helpers |
| `frontend/src/components/UnifiedBotDashboard.tsx` | WA inbox UI |
| `frostyagent.com.nginx` | `/bot/` routing |
| `docs/WHATSAPP_WEBHOOK_DEMO.md` | Webhook target rules |

---

## 16. One-line Mental Model

**Meta → one webhook that owns AI + pause check · `whatsapp_log` = inbox truth · `session_state.bot_paused` = handoff truth · normalize phones everywhere · one phone_number_id per tenant.**
