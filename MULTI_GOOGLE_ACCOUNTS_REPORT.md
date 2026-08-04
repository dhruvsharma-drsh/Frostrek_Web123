# Multi-Google Account Implementation Report

**Date:** 2026-07-20  
**Feature:** Up to 5 Google accounts per tenant, priority waterfall booking, per-account rules, widget status + slot cards

---

## Summary

Tenants can connect **up to 5 Google accounts**. Each account has its own workspace rules (calendars, duration, public hours, etc.). When the bot schedules a meeting, it checks accounts in **priority order** (1 → 5) for the **same requested time**. The widget shows live status messages during checks. If no account is free, it returns **slot offer cards** grouped by calendar owner.

---

## Database Tables & Migrations

### New tables

#### `tenant_google_accounts`
| Column | Type | Notes |
|--------|------|-------|
| `id` | TEXT PK | UUID generated in app |
| `tenant_id` | TEXT | Tenant owner |
| `email` | TEXT | Google account email |
| `display_name` | TEXT | Shown in UI / widget cards |
| `access_token` / `refresh_token` | TEXT | Encrypted at rest |
| `token_expiry` | TIMESTAMP | |
| `scope` | TEXT | |
| `connected` | BOOLEAN | Per-account disconnect |
| `priority` | INTEGER | 1 = checked first |
| `created_at` / `updated_at` | TIMESTAMP | |

**Constraints:** `UNIQUE (tenant_id, email)`  
**Index:** `idx_tenant_google_accounts_tenant_priority` on `(tenant_id, priority)` where `connected = TRUE`

#### `tenant_google_workspace_account`
Per-account booking rules (replaces single-row `tenant_google_workspace` for scheduling).

| Column | Type |
|--------|------|
| `account_id` | TEXT PK |
| `tenant_id` | TEXT |
| `booking_calendar_id` | TEXT |
| `conflict_calendar_ids` | TEXT (JSON array) |
| `synced_timezone` | TEXT |
| `calendar_list_json` | TEXT |
| `meeting_duration_min`, buffers, `min_notice_min`, `lookahead_days` | INTEGER |
| `public_hours_*` | BOOLEAN / TEXT |
| `last_synced_at`, `updated_at` | TIMESTAMP |

**Index:** `idx_workspace_account_tenant` on `(tenant_id)`

### Legacy tables (retained)

- `google_oauth_tokens` — still updated as **mirror of primary account** for older code paths
- `tenant_google_workspace` — legacy tenant-level row; new code uses `tenant_google_workspace_account`

### Migration

- **Function:** `migrate_legacy_google_accounts()` in `backend/services/google_accounts.py`
- **Runs on:** `init_conversation_table()` startup (backend `db_config.py`)
- **Action:** Copies connected rows from `google_oauth_tokens` → `tenant_google_accounts` (priority 1) and `tenant_google_workspace` → `tenant_google_workspace_account`
- **Live run:** Migrated **11** existing connected accounts successfully

### Schema DDL location

- `backend/db_config.py` — `init_conversation_table()`
- `frosty-langgraph/db_config.py` — same tables for LangGraph service

---

## API Changes

Base prefix: `/tenant/google-workspace` (frontend: `/api/tenant/google-workspace`)

| Method | Path | Change |
|--------|------|--------|
| GET | `/status` | Returns `accounts[]`, `account_count`, `max_accounts` (+ legacy top-level fields for primary) |
| POST | `/sync?account_id=` | Sync one account |
| GET/PATCH | `/rules?account_id=` | Per-account rules |
| PATCH | `/accounts/reorder` | Body: `{ account_ids: string[] }` |
| DELETE | `/accounts/{account_id}` | Disconnect one account |
| GET | `/limits` | `{ max_accounts, connected_count, can_add_more }` |
| GET/POST/PATCH/DELETE | `/events` | Optional `account_id` query/body |

### OAuth

- `GET /auth/google` — returns **400** if tenant already has 5 connected accounts
- `GET /auth/google/callback` — creates/updates account by email, runs `sync_workspace(tenant_id, account_id)`
- `DELETE /auth/google/disconnect?account_id=` — one account; omit `account_id` to disconnect all

---

## Bot (LangGraph) Behavior

### Priority waterfall (`schedule_meeting_node`)

1. Stream: `"Checking calendar for {owner}..."`
2. Per account: public hours → min notice → freeBusy on conflict calendars
3. First free account → `create_meeting(..., account_id=...)`
4. If busy and more accounts: `"That slot isn't free. Checking another calendar for you..."`
5. If none free: `find_free_slots` per account → `api_response.slot_offers[]`

### Slot confirmation

Widget sends hidden message:  
`__BOOK_SLOT__{"account_id","start_iso","end_iso","owner_name"}`  
→ books on that account without showing payload to user.

### Stream events (widget)

- `{ "status": "Checking calendar for …" }` — live status under bot bubble
- `{ "final": { "reply", "slot_offers": [...] } }` — text + owner cards

---

## Frontend

### Workspace (`/dashboard/workspace`)

- Account list with priority badges (#1, #2, …)
- **Add account** (hidden at 5)
- Per-account rules editor (select account tab)
- Disconnect selected account
- Events/sync/rules scoped by `account_id`

### Widget (`Chatbot.tsx`)

- Status line during calendar checks
- Slot offer cards (owner name + clickable times)
- `sendHiddenMessage()` for slot booking

---

## Key Files Changed

| Area | Files |
|------|-------|
| Schema | `backend/db_config.py`, `frosty-langgraph/db_config.py` |
| Accounts service | `backend/services/google_accounts.py`, `frosty-langgraph/services/google_accounts.py` |
| Auth | `backend/services/google_auth.py`, `frosty-langgraph/services/google_auth.py` |
| Workspace API | `backend/services/google_workspace.py`, `backend/routes/google_workspace.py` |
| OAuth | `backend/app.py` |
| Bot scheduling | `frosty-langgraph/nodes.py`, `tools/calendar_tool.py`, `tools/workspace_settings.py`, `tools/stream_status.py` |
| Streaming | `frosty-langgraph/main.py` |
| UI | `frontend/src/app/dashboard/workspace/page.tsx`, `frontend/Chatbot.tsx` |

---

## Manual Test Checklist

- [ ] Connect account 1 → sync → rules save
- [ ] Add account 2 → both appear with priority 1 & 2
- [ ] 6th connect blocked with clear error
- [ ] Book when priority-1 free → books on #1, widget shows checking message
- [ ] Priority-1 busy, #2 free → books on #2 with status updates
- [ ] All busy at requested time → slot cards per owner
- [ ] Click slot card → meeting booked on correct account
- [ ] Different public hours per account respected
- [ ] Disconnect one account → others still work
- [ ] Reconnect same email updates tokens (encrypted)

---

## Notes

- **Priority:** Lower number = higher priority (checked first).
- **New accounts** append at next priority (2, 3, … up to 5).
- **Timezone:** Synced per account; bot uses account-specific `synced_timezone` when booking.
- **Legacy:** Primary account still mirrored to `google_oauth_tokens` for older joins in tenant profile APIs.
