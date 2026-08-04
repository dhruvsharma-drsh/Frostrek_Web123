# Domain Pitfalls

**Domain:** Multi-tenant AI Chatbot
**Researched:** 2026-03-25

## Critical Pitfalls

### Pitfall 1: Ghost Redirections on OAuth
**What goes wrong:** User loses session state on callback.
**Why it happens:** Local dev vs production redirect URL mismatches. Duplicate env variables.
**Prevention:** Unify callback paths.
**Detection:** 401s after successful Google/Slack approval.

### Pitfall 2: Langgraph Byte Validation Crash
**What goes wrong:** Graph halts processing multipart/form-data.
**Why it happens:** Passing un-encoded bytes deeper into state.
**Prevention:** Sanitize payloads before State transitions.

## Phase-Specific Warnings
| Phase Topic | Likely Pitfall | Mitigation |
|-------------|---------------|------------|
| OAuth Auth | Duplicate env overrides breaking callback | Check Supabase config carefully. |
| Voice Tools | Placeholder files skipping init | Ensure local voice dir setup. |
| Nginx | 404 on proxy paths | Verify routing strip-prefixes align. |
