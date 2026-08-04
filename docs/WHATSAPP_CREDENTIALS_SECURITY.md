# Manual WhatsApp credentials (encrypted, per-tenant)

Until Meta Embedded Signup / OAuth is fully available, tenants paste:
- Permanent access token
- Phone number ID
- WABA ID

## Storage
Table: `whatsapp_credentials`
- `whatsapp_access_token` stored as **Fernet ciphertext** (`ENCRYPTION_KEY`)
- Row keyed by `tenant_id` (unique)
- Same `phone_number_id` cannot be active on two tenants

## Save APIs
- `POST /tenant/whatsapp/auth/whatsapp/save` (dashboard JWT / X-Tenant-Id)
- `POST /auth/whatsapp/save` (legacy + Next.js server routes)
- Next `metaStorage.securelySaveWhatsAppCredentials` → calls backend (never writes plaintext via Supabase)

## Use
Send / webhook / media download decrypt with `resolve_whatsapp_token()` then call Meta.

**No env / hardcoded token fallbacks.** Access tokens and phone number IDs for sending must come from `whatsapp_credentials`. Missing row → send fails with “WhatsApp not connected.”

Legacy plaintext rows still decrypt via pass-through until the tenant re-saves.

## Status API
`GET /whatsapp/status` returns `access_token` **masked** + `access_token_set: true`.
Full token is never returned to the browser.

## Env (allowed)
| Variable | Purpose |
|----------|---------|
| `ENCRYPTION_KEY` | Shared Fernet key (backend + langgraph) |
| `META_APP_ID` / `META_APP_SECRET` / `META_REDIRECT_URI` | Meta **app** OAuth |
| `META_WABA_ID` / `META_PHONE_NUMBER_ID` | OAuth callback defaults only (not send path) |
| `WHATSAPP_VERIFY_TOKEN` | Webhook hub.verify_token |
| `WHATSAPP_TEMPLATE_NAME` | Outside-24h template name |

Do **not** set `WHATSAPP_ACCESS_TOKEN`, `META_TEST_TOKEN`, or related phone/token overrides — they are unused and removed.
