# Frosty-SaaS — Technical Report

**Product:** Frostrek AI Chatbot Platform  
**Production URL:** https://frostyagent.com  
**Organization:** Frostrek LLP  
**Document type:** Technical architecture & operations reference  
**Audience:** Developers, tech leads, DevOps engineers  
**Last updated:** July 2026  

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [Product Scope & Capabilities](#2-product-scope--capabilities)
3. [System Architecture](#3-system-architecture)
4. [Technology Stack](#4-technology-stack)
5. [Repository Structure](#5-repository-structure)
6. [Service Breakdown](#6-service-breakdown)
7. [Core Operations & Data Flows](#7-core-operations--data-flows)
8. [LangGraph Bot Engine](#8-langgraph-bot-engine)
9. [Authentication & Authorization](#9-authentication--authorization)
10. [Billing & Credit System](#10-billing--credit-system)
11. [Integrations](#11-integrations)
12. [Database Schema](#12-database-schema)
13. [API Reference](#13-api-reference)
14. [Frontend Application](#14-frontend-application)
15. [Embeddable Widget](#15-embeddable-widget)
16. [Admin & Operator Features](#16-admin--operator-features)
17. [Compliance & Security](#17-compliance--security)
18. [Configuration Reference](#18-configuration-reference)
19. [Local Development](#19-local-development)
20. [Deployment & CI/CD](#20-deployment--cicd)
21. [Operational Considerations](#21-operational-considerations)
22. [Glossary](#22-glossary)

---

## 1. Executive Summary

**Frosty-SaaS** is a multi-tenant Software-as-a-Service platform that enables businesses to deploy AI-powered customer support agents across multiple channels — website chat widgets, WhatsApp Business, and unified cross-channel bots. The platform combines retrieval-augmented generation (RAG), agentic workflows (scheduling, email, messaging), credit-based billing, and live human handoff into a single product.

### What the platform does

| Capability | Description |
|------------|-------------|
| **Website AI Bot** | Embeddable chat widget with streaming responses, voice, and TTS |
| **WhatsApp Bot** | Meta Business API integration for automated WhatsApp support |
| **Unified Bot** | Single knowledge base and persona across website + WhatsApp |
| **Knowledge Base (RAG)** | Document upload + website scraping with Gemini embeddings + pgvector |
| **Agentic Actions** | Schedule/reschedule/cancel meetings, send emails, WhatsApp messages |
| **Live Handoff** | Admin takeover of AI conversations via WebSocket |
| **Credit Billing** | Pay-as-you-go credits via Razorpay (INR) |
| **Analytics** | Conversation trends, leads, topics, heatmaps |
| **Compliance** | GDPR export/delete, audit trails, consent, retention policies |

### High-level component map

```
┌─────────────────────────────────────────────────────────────────────┐
│                    frostyagent.com (Nginx / EC2)                   │
└─────────────────────────────────────────────────────────────────────┘
         │                    │                         │
    /api/*              /* (Next.js)              /bot/* (optional)
         │                    │                         │
         ▼                    ▼                         ▼
┌──────────────┐    ┌──────────────┐          ┌──────────────┐
│   Backend    │    │   Frontend   │          │  LangGraph   │
│   FastAPI    │◄───│   Next.js    │──/bot-api─►│  Bot API     │
│   :8010      │    │   :4011      │          │  :8012       │
└──────┬───────┘    └──────────────┘          └──────┬───────┘
       │                                              │
       ├──────────────────┬───────────────────────────┤
       ▼                  ▼                           ▼
┌──────────────┐   ┌──────────────┐          ┌──────────────┐
│  Supabase    │   │    Redis     │          │Celery Worker │
│  PostgreSQL  │   │ cache/broker │          │ (scraper)    │
│  + pgvector  │   └──────────────┘          └──────────────┘
└──────────────┘
       │
       ▼
 External: OpenAI, Gemini, Razorpay, Meta, Google, Slack, Twilio, SMTP
```

---

## 2. Product Scope & Capabilities

### 2.1 In Scope (Current Product)

**Tenant-facing features:**
- Account registration, login (email/password + Google OAuth via Supabase)
- Multi-step onboarding (profile → service selection → bot config → knowledge → billing)
- Per-channel bot dashboards: Website, WhatsApp, Social, Combined/Unified
- Knowledge management: PDF/document upload, website scraper with job tracking
- Integration management: Google Calendar, Slack, WhatsApp Business, LinkedIn/Meta
- Conversation history, lead capture, AI-generated summaries
- Credit wallet with per-bot allocation and low-credit alerts
- Razorpay credit purchases (PAYG model)
- API key generation for widget embedding
- Analytics dashboard (overview, trends, topics, heatmap)
- AI Insights feature (configurable per tenant)
- Profile management with email/phone OTP verification

**End-user (customer) features:**
- Real-time streaming chat (SSE)
- Voice input/output and TTS
- Meeting scheduling via Google Calendar
- Email sending on behalf of business
- WhatsApp message handoff
- Human agent takeover (seamless mode switch)

**Platform admin features:**
- Super admin tenant management (CRUD, credit top-up)
- Model configuration (OpenAI/Gemini per tenant or global)
- Live conversation monitoring and takeover
- Handoff event logs
- Operator tables (flags, notes, tags, moderation)

### 2.2 Out of Scope / Not Primary

- Multi-region deployment (single EC2 production instance)
- Automated test suite in CI pipeline
- Native mobile apps (widget is web/React only)
- White-label reseller portal (single-brand Frostrek)

### 2.3 Service Tiers (Logical)

| Tier | Channels | Notes |
|------|----------|-------|
| Website Bot | `website` channel only | Widget embed + scraper |
| WhatsApp Bot | `whatsapp` channel | Requires Meta Business setup |
| Unified Bot | `website` + `whatsapp` | Shared KB, merged onboarding |

---

## 3. System Architecture

### 3.1 Architectural Pattern

The system uses a **modular monolith + inference microservice** pattern:

| Service | Role | Port (prod host) |
|---------|------|------------------|
| **frontend** | Next.js SSR/CSR, marketing site, tenant dashboard, API proxy | 4011 → 3000 |
| **backend** | FastAPI monolith: auth, CRUD, billing, webhooks, WebSockets | 8010 → 8000 |
| **langgraph** | Bot inference engine: chat, SSE, voice WS, compliance | 8012 → 8001 |
| **celery_worker** | Async website scraping → embed → store in KB | — |
| **redis** | Reply cache, PAYG config cache, Celery broker | 6379 (internal) |

### 3.2 Request Routing

**Production (Nginx):**
- `https://frostyagent.com/api/*` → Backend container (`127.0.0.1:8010`)
- `https://frostyagent.com/*` → Frontend container (`127.0.0.1:4011`)
- `https://frostyagent.com/bot/*` → LangGraph container directly (`127.0.0.1:8012`) — optional direct path

**Next.js rewrites (`frontend/next.config.ts`):**
- `/api/*` → Backend (with exceptions for `/api/wallet`, `/api/scraper`, `/api/tenant/ai-insights` which keep `/api` prefix)
- `/bot-api/*` → LangGraph (`127.0.0.1:8001`)
- `/webhook/*` → Backend (Meta WhatsApp webhooks)
- `/whatsapp/*` → LangGraph WhatsApp handlers

**SSE streaming:** Widget chat uses `POST /bot-api/chat/stream`. A dedicated Next.js route (`app/api/bot-stream/route.ts`) proxies SSE without buffering for reliable streaming.

### 3.3 Inter-Service Communication

```
Frontend ──HTTP──► Backend        (tenant APIs, auth, billing)
Frontend ──HTTP──► LangGraph      (bot chat via /bot-api rewrite)
LangGraph ──HTTP──► Backend       (config flush, internal callbacks)
Backend ◄──WebSocket──► Admin UI  (live handoff, admin chat)
LangGraph ◄──WebSocket──► Widget  (real-time chat, voice)
Celery Worker ──HTTP/DB──► Supabase (scrape → embed → knowledge_base_gemini)
All services ──► Supabase PostgreSQL
All services ──► Redis (optional fallback to in-memory)
```

### 3.4 Data Stores

| Store | Usage |
|-------|-------|
| **PostgreSQL (Supabase)** | Primary persistence: tenants, conversations, KB vectors, billing, integrations |
| **pgvector** | Vector similarity search for RAG (`knowledge_base_gemini` table) |
| **Redis** | Response cache, Celery task queue, PAYG config cache |
| **localStorage (browser)** | Tenant JWT (`frosty_token`) |

---

## 4. Technology Stack

### 4.1 Frontend

| Technology | Version / Notes |
|------------|-----------------|
| Next.js | 16 (App Router) |
| React | 19 |
| TypeScript | Strict mode |
| Tailwind CSS | v4 |
| Framer Motion, GSAP | Animations (marketing pages) |
| Three.js / Spline | 3D hero sections |
| Recharts | Analytics charts |
| Axios | HTTP client |
| Supabase JS | Google OAuth client |

### 4.2 Backend

| Technology | Usage |
|------------|-------|
| FastAPI | HTTP API framework |
| Uvicorn | ASGI server |
| psycopg2 + asyncpg | Sync + async PostgreSQL |
| PyJWT + bcrypt | Auth tokens and password hashing |
| Razorpay SDK | Payment processing |
| redis / redis.asyncio | Caching |
| websockets | Admin live chat |

### 4.3 Bot Engine (frosty-langgraph)

| Technology | Usage |
|------------|-------|
| LangGraph | Stateful agent workflow graph |
| LangChain | LLM orchestration utilities |
| FastAPI (`bot_api.py`) | Bot HTTP/WebSocket API |
| httpx | Async HTTP to backend |
| Celery 5.4 | Scraper task queue |
| Playwright + BeautifulSoup | JS-rendered page scraping |
| Gemini `gemini-embedding-001` | RAG embeddings |

### 4.4 Infrastructure

| Technology | Usage |
|------------|-------|
| Docker Compose | Local + production orchestration |
| Nginx | Reverse proxy + SSL termination |
| GitHub Actions | CI/CD to EC2 |
| Certbot | SSL certificates |
| AWS EC2 | Production hosting |

---

## 5. Repository Structure

```
Frosty-Saas/
├── frontend/                  # Next.js tenant dashboard + marketing site
│   ├── src/app/
│   │   ├── (marketing)/       # Public landing, pricing, legal pages
│   │   ├── dashboard/         # Authenticated tenant dashboard
│   │   ├── login/             # Auth pages
│   │   ├── onboarding/        # Profile onboarding
│   │   └── api/               # Next.js API routes (SSE proxy, widget download)
│   ├── src/components/        # Shared UI components
│   └── next.config.ts         # API rewrites to backend/langgraph
│
├── backend/                   # FastAPI monolith
│   ├── app.py                 # Main application (~6,500 lines)
│   ├── main.py                # Entry re-export
│   ├── config.py              # Environment settings
│   ├── db_config.py           # DB pool + runtime DDL
│   ├── credit_engine.py       # Atomic credit operations
│   ├── routes/                # Modular routers (billing, wallet, whatsapp)
│   ├── middleware/            # credit_guard
│   ├── sql/                   # Supabase migrations (RLS, admin tables)
│   └── static/widget.js       # Legacy script embed
│
├── frosty-langgraph/          # AI bot inference service
│   ├── bot_api.py             # Bot HTTP/WS API (~2,200 lines)
│   ├── main.py                # LangGraph graph definition + session orchestration
│   ├── nodes.py               # Graph nodes (~4,400 lines)
│   ├── state.py               # TypedDict agent state
│   ├── credit_engine.py       # Bot-side credit checks
│   ├── tools/                 # calendar, email, whatsapp, tts, voice, llm
│   ├── services/              # rag_engine, bot_config, scraper_worker, email
│   ├── compliance/            # GDPR, audit, consent, retention
│   └── session_store.py       # DB-backed conversation state
│
├── frosty-widget/             # NPM package @frostrek_ai/widget
│   ├── templates/FrostyWidget.tsx
│   ├── bin/init.js            # CLI: npx @frostrek/widget init
│   └── package.json
│
├── docker-compose.yml         # 5-service orchestration
├── frostyagent.com.nginx     # Production Nginx config
├── AWS_DEPLOYMENT_GUIDE.md    # Manual deployment steps
├── .github/workflows/deploy.yml
└── TECHNICAL_REPORT.md        # This document
```

---

## 6. Service Breakdown

### 6.1 Backend (`backend/`)

The backend is the **business logic hub**. It owns tenant lifecycle, billing, integrations, webhooks, and admin operations.

| Module | Path | Responsibility |
|--------|------|----------------|
| App entry | `app.py` | Monolithic FastAPI app with 90+ route handlers |
| Config | `config.py` | CORS, OAuth credentials, billing keys, feature flags |
| Database | `db_config.py` | Connection pool, runtime table creation |
| Credits | `credit_engine.py` | Atomic deduct, wallet sync, usage logs |
| Credit guard | `middleware/credit_guard.py` | Route-level credit enforcement |
| Billing | `routes/billing.py` | Razorpay buy/verify/transactions |
| Wallet | `routes/wallet_router.py` | Per-bot credit allocation |
| Onboarding | `routes/service_onboarding_router.py` | Service wizard state machine |
| Scraper API | `scraper_router.py` | Trigger/monitor Celery scrape jobs |
| WhatsApp | `routes/whatsapp_webhook.py`, `routes/whatsapp_dashboard.py` | Meta webhooks + tenant dashboard |
| AI Insights | `routes/ai_insights.py` | Tenant AI insights toggle/generate |
| WebSockets | `ws_manager.py` | Admin live chat relay |
| Email | `services/email_service.py` | SMTP transactional email |
| Slack | `services/slack_notifier.py` | Meeting/lead notifications |
| Google | `services/google_auth.py` | Calendar OAuth token management |

**Startup behavior:** Loads `backend/.env`, initializes DB pool, mounts routers, connects Redis (graceful fallback if unavailable). Fails fast if `OPENAI_API_KEY` is missing.

### 6.2 LangGraph Bot Engine (`frosty-langgraph/`)

The bot engine is the **inference and action layer**. It runs the LangGraph state machine, performs RAG retrieval, executes tools, and streams responses.

| Module | Path | Responsibility |
|--------|------|----------------|
| Bot API | `bot_api.py` | `/chat`, `/chat/stream`, voice WS, TTS, compliance endpoints |
| Graph | `main.py` | Compiles StateGraph, session turn orchestration |
| Nodes | `nodes.py` | Intent classification, RAG chat, meeting/email/WhatsApp flows |
| State | `state.py` | TypedDict: session, intent, meeting, email, messages |
| RAG | `services/rag_engine.py` | Gemini embeddings + pgvector similarity search |
| Bot config | `services/bot_config.py` | Per-tenant persona, model, business hours |
| LLM proxy | `llm_proxy.py` | Model routing (OpenAI/Gemini/Groq) |
| Session store | `session_store.py` | Persist/restore graph state per session |
| Scraper worker | `services/scraper_worker.py` | Celery BFS crawl → chunk → embed → store |
| Compliance | `compliance/*.py` | GDPR export/delete, audit trail, circuit breakers |
| Voice | `voice_call.py`, `tools/voice_tool.py`, `tools/tts_tool.py` | Real-time voice + TTS streaming |
| Tools | `tools/*.py` | calendar_tool, email_tool, whatsapp_tool, chat_logger |

**Startup behavior:** Pre-warms DB pools, Redis, and Gemini embedding client to avoid cold-start latency on first request.

### 6.3 Frontend (`frontend/`)

| Area | Path | Responsibility |
|------|------|----------------|
| Marketing | `app/(marketing)/` | Landing page, pricing, features, legal (terms/privacy) |
| Auth | `app/login/`, `app/register/` | Email/password + Google OAuth |
| Onboarding | `app/onboarding/profile/`, `dashboard/onboarding/` | Profile + service wizard |
| Dashboard shell | `dashboard/_shared/index.tsx` | JWT auth guard, sidebar, tenant context |
| Channel dashboards | `components/*BotDashboard.tsx` | Website, WhatsApp, Unified, Social UIs |
| Credits | `components/CreditManager.tsx` | Wallet balance, bot allocation |
| API proxy | `app/api/bot-stream/route.ts` | Unbuffered SSE proxy |
| Widget snippet | `dashboard/services/widgetSnippetCode.ts` | Embed code generator |

### 6.4 Embeddable Widget (`frosty-widget/`)

Published as **`@frostrek_ai/widget`** on NPM. Provides:
- Glassmorphism chat UI (`FrostyWidget.tsx`)
- SSE streaming, WebSocket fallback, voice/TTS
- CLI init: `npx @frostrek/widget init` (detects framework, writes env, copies component)
- Peer dependency: `lucide-react`

---

## 7. Core Operations & Data Flows

### 7.1 Tenant Registration Flow

```
User → POST /auth/register
  → Create tenants row (email, password_hash)
  → Create bot_config, tenant_features defaults
  → Generate API key: frosty_<tenant_prefix>_<secret>
  → Issue JWT (frosty_token)
  → Add 10,000 signup bonus credits (FREE_TRIAL_CREDITS)
  → Redirect to /onboarding/profile if onboarding incomplete
```

### 7.2 Service Onboarding Flow

```
Dashboard → POST /api/onboarding/start { service: "website" | "unified" | ... }
  → Create service_onboarding row with step tracking
  → Steps: bot_config → knowledge_base → billing
  → On completion: unlock API key, enable feature flags
  → Unified: additional steps via /api/onboarding/unified/*
     (connect WhatsApp → merge KB → activate)
```

### 7.3 Website Chat Flow (End User)

```
Widget → POST /bot-api/chat/stream
  Headers: X-API-Key: frosty_...
  Body: { message, session_id, channel: "website" }

LangGraph bot_api.py:
  1. Validate API key → resolve tenant_id
  2. check_credits() → 402 if insufficient
  3. Load session state from session_store
  4. Run LangGraph: classify_intent → route → tools/RAG
  5. atomic_deduct() credits based on token usage
  6. Stream SSE tokens to client
  7. Persist messages to conversation_memory, chat_logs
  8. Capture leads if intent triggers lead capture
```

### 7.4 RAG Retrieval Flow

```
User question
  → classify_intent_node detects knowledge query
  → rag_engine.query():
      1. Embed question with Gemini gemini-embedding-001
      2. pgvector cosine similarity on knowledge_base_gemini
      3. Filter by tenant_id
      4. Return top-k chunks
  → Inject chunks into LLM context
  → Generate grounded response
```

### 7.5 Website Scraping Flow

```
Dashboard → POST /api/scraper/start { url, max_pages }
  → Create scrape_jobs row (status: pending)
  → Celery task dispatched to celery_worker

Celery worker (scraper_worker.py):
  1. BFS crawl with Playwright (JS rendering)
  2. Extract text with BeautifulSoup
  3. Chunk text
  4. Embed each chunk with Gemini
  5. Upsert into knowledge_base_gemini
  6. Update scrape_jobs status → completed

Dashboard polls GET /api/scraper/status/{job_id}
```

### 7.6 Human Handoff Flow

```
Admin dashboard → POST /admin/sessions/{session_id}/takeover
  → Update chat_sessions.mode = "human"
  → Emit WebSocket event to /ws/admin/{tenant_id}
  → Admin messages relayed via /ws/chat/{session_id}
  → End user widget receives human agent messages

Release: POST /admin/sessions/{session_id}/release
  → mode = "ai", resume LangGraph handling
```

### 7.7 WhatsApp Message Flow

```
Meta → GET/POST /webhook/whatsapp (verification + inbound messages)
  → Backend or LangGraph webhook handler
  → Resolve tenant from phone number ID
  → Same LangGraph pipeline with channel=whatsapp
  → Reply via Meta Graph API
  → Log to whatsapp_log
```

### 7.8 Credit Purchase Flow

```
Dashboard → GET /api/billing/payg-config (credits per rupee)
  → POST /api/billing/buy-credits { amount_inr }
  → Razorpay order created
  → Client completes Razorpay checkout
  → POST /api/billing/verify-payment { razorpay_* }
  → add_credits() to tenant_wallet
  → Record in credit_transactions
```

---

## 8. LangGraph Bot Engine

### 8.1 Graph Topology

```
                    ┌─────────────────┐
                    │ classify_intent │  (classify_and_respond_node)
                    └────────┬────────┘
                             │ route_by_intent
         ┌───────────────────┼───────────────────┬──────────────┐
         ▼                   ▼                   ▼              ▼
┌────────────────┐ ┌────────────────┐ ┌──────────────┐ ┌──────────────┐
│schedule_meeting│ │reschedule_meet │ │ email_flow   │ │send_whatsapp │
└────────────────┘ └────────────────┘ └──────────────┘ └──────────────┘
         │                   │                   │              │
         └───────────────────┴───────────────────┴──────────────┘
                             ▼
                    ┌─────────────────┐
                    │ cancel_meeting  │
                    └────────┬────────┘
                             ▼
                           END

Direct to END (no further nodes):
  - normal_chat (response finalized in classify node)
  - missing_information
  - out_of_scope
```

### 8.2 Supported Intents

| Intent | Action |
|--------|--------|
| `normal_chat` | RAG-grounded conversational reply |
| `schedule_meeting` | Google Calendar event creation |
| `reschedule_meeting` | Modify existing calendar event |
| `cancel_meeting` | Cancel calendar event |
| `send_email` / `send_email_only` | SMTP email via email_flow_node |
| `send_whatsapp` | Outbound WhatsApp message |
| `confirmation_reply` | User confirming pending action (schedule/email) |
| `missing_information` | Ask user for required fields |
| `out_of_scope` | Polite decline for unsupported requests |

### 8.3 Agent State (`state.py`)

Key state fields carried across graph nodes:

| Field | Type | Purpose |
|-------|------|---------|
| `session_id` | str | Conversation identifier |
| `tenant_id` | str | Multi-tenant isolation |
| `messages` | list | Conversation history |
| `intent` | IntentPayload | Detected intent + structured data |
| `meeting` | MeetingData | Date, time, title, participants |
| `email` | EmailData | Address, subject, body |
| `response` | str | Final reply text |
| `channel` | str | website / whatsapp |
| `rag_context` | str | Retrieved KB chunks |
| `bot_config` | dict | Tenant persona settings |

### 8.4 Tools

| Tool | File | External Dependency |
|------|------|---------------------|
| Calendar | `tools/calendar_tool.py` | Google Calendar API |
| Email | `tools/email_tool.py` | SMTP |
| WhatsApp | `tools/whatsapp_tool.py` | Meta Graph API |
| LLM | `tools/llm_tool.py` | OpenAI / Gemini / Groq |
| TTS | `tools/tts_tool.py` | ElevenLabs / Cartesia |
| Voice | `tools/voice_tool.py` | Deepgram transcription |
| Chat Logger | `tools/chat_logger.py` | PostgreSQL |
| Instagram | `tools/instagram_tool.py` | Meta Instagram API |

---

## 9. Authentication & Authorization

### 9.1 Auth Mechanisms

| Mechanism | Used By | Header/Token | Scope |
|-----------|---------|--------------|-------|
| **JWT Bearer** | Tenant dashboard | `Authorization: Bearer <jwt>` | Full tenant APIs |
| **API Key** | Widget, bot clients | `X-API-Key: frosty_<prefix>_<secret>` | Chat, bot-config read |
| **Supabase OAuth** | Google login | Supabase session → backend social-login | Account creation/linking |
| **Super Admin Key** | Platform admin | `SUPER_ADMIN_KEY` header/query | `/super/*` endpoints |
| **Admin Key** | Legacy admin | `ADMIN_KEY` | `/admin/*` HTML panels |
| **Meta Verify Token** | WhatsApp webhook | Query param `hub.verify_token` | Webhook verification only |

### 9.2 JWT Payload

```json
{
  "tenant_id": "uuid",
  "email": "user@example.com",
  "exp": 1234567890
}
```

Stored client-side in `localStorage.frosty_token`. Validated on every protected backend route.

### 9.3 API Key Format

```
frosty_<8-char-tenant-prefix>_<32-char-secret>
```

Generated at registration. Regeneratable via `POST /tenant/api-key/regenerate`. Required for all widget/bot-api calls.

### 9.4 Authorization Model

- All tenant data queries filter by `tenant_id` from JWT or API key resolution
- Feature flags in `tenant_features` gate channel access (website_bot, whatsapp_bot, etc.)
- Supabase RLS policies on admin tables (`admin_users`, `admin_audit_logs`, etc.)
- Bot pause enforced when `bot_wallet.remaining_credits <= 0`

---

## 10. Billing & Credit System

### 10.1 Credit Model

Credits are the platform's internal currency. Tenants purchase credits via Razorpay and allocate them to individual bots.

```
Tenant Wallet (tenant_wallet)
  ├── unallocated_credits
  └── Bot Wallets (bot_wallet)
        ├── website_bot.remaining_credits
        ├── whatsapp_bot.remaining_credits
```

### 10.2 Credit Operations

| Operation | Function | Location |
|-----------|----------|----------|
| Purchase | `add_credits()` | `credit_engine.py` |
| Consume | `atomic_deduct()` | `credit_engine.py` |
| Check | `check_credits()` | `credit_engine.py` |
| Allocate | Wallet router | `routes/wallet_router.py` |
| Guard | `credit_guard` middleware | API routes requiring credits |

### 10.3 Deduction Rules

1. **Atomic:** Check + deduct in single DB transaction (no TOCTOU race)
2. **Priority:** Bot wallet first → tenant unallocated fallback → reject
3. **Rate:** Configurable per model via `model_credit_rates` table
4. **Formula:** `ceil(tokens / 1000) * CREDITS_PER_1K_TOKENS`
5. **Idempotency:** Duplicate deduct within 60s for same session_id is skipped
6. **Rejection:** Returns HTTP 402, bot does not serve reply

### 10.4 Default Thresholds

| Variable | Default | Effect |
|----------|---------|--------|
| `FREE_TRIAL_CREDITS` | 10,000 | Signup bonus |
| `LOW_CREDIT_THRESHOLD` | 1,000 | Warning alert |
| `ZERO_CREDIT_THRESHOLD` | 10 | Bot auto-pause |
| `CREDITS_PER_RUPEE` | Configurable | PAYG conversion rate |

### 10.5 Razorpay Integration

- Currency: INR
- Flow: Create order → Client checkout → Server verify signature → Credit wallet
- Transaction history: `GET /api/billing/transactions`
- Config endpoint: `GET /api/billing/payg-config` (cached in Redis)

---

## 11. Integrations

### 11.1 Google Calendar

| Item | Detail |
|------|--------|
| OAuth flow | `GET /auth/google` → callback → store in `google_oauth_tokens` |
| Used by | `schedule_meeting`, `reschedule_meeting`, `cancel_meeting` nodes |
| Disconnect | `DELETE /auth/google/disconnect` |
| Scopes | Calendar read/write |

### 11.2 Slack

| Item | Detail |
|------|--------|
| OAuth flow | `GET /auth/slack` → callback → `slack_tokens` |
| Purpose | Notifications for new leads, scheduled meetings |
| Service | `services/slack_notifier.py` |

### 11.3 WhatsApp Business (Meta)

| Item | Detail |
|------|--------|
| Webhook | `GET/POST /webhook/whatsapp` |
| Tenant setup | Dashboard WhatsApp connect flow |
| Credentials | `whatsapp_credentials` table |
| AI replies | `services/whatsapp_ai.py` |
| Dashboard | `routes/whatsapp_dashboard.py` |
| Handoff | `POST /whatsapp/handoff` (LangGraph) |

### 11.5 Email (SMTP)

- Transactional email via configurable SMTP (Gmail default)
- Used for: OTP verification, bot-initiated emails, notifications
- Service: `services/email_service.py` (both backend and langgraph copies)

### 11.6 SMS (Twilio)

- Phone OTP verification during profile updates
- Provider gated by `SMS_PROVIDER=twilio` env var

### 11.7 Voice & TTS

| Provider | Usage |
|----------|-------|
| Deepgram | Speech-to-text (voice input) |
| ElevenLabs / Cartesia | Text-to-speech streaming |
| WebSocket | `/ws/voice-call/{session_id}` |

---

## 12. Database Schema

### 12.1 Core Tenant Tables

| Table | Primary Purpose | Key Columns |
|-------|-----------------|-------------|
| `tenants` | Account records | id, email, password_hash, api_key, plan, onboarding_step |
| `bot_config` | Bot persona/settings | tenant_id, bot_name, system_prompt, model, channels, business_hours |
| `tenant_features` | Feature flags | tenant_id, feature_name, enabled |
| `tenant_wallet` | Credit pool | tenant_id, total_credits, unallocated_credits |
| `bot_wallet` | Per-bot credits | tenant_id, bot_id, allocated_credits, remaining_credits, paused |

### 12.2 Conversation Tables

| Table | Purpose |
|-------|---------|
| `chat_sessions` | Session metadata (channel, mode: ai/human) |
| `conversation_memory` | Message history (role, content, session_id) |
| `session_state` | LangGraph state JSON blob |
| `conversation_summary` | Rolling AI summaries |
| `chat_logs` | Intent-tagged audit logs |
| `user_profile` | Per-session user name/email/language |
| `leads` | Captured lead information |
| `handoff_events` | Human takeover audit trail |

### 12.3 Knowledge Base

| Table | Purpose |
|-------|---------|
| `knowledge_base_gemini` | Text chunks + vector embeddings (pgvector) |
| `scrape_jobs` | Website scraper job tracking |

### 12.4 Integration Tables

| Table | Purpose |
|-------|---------|
| `google_oauth_tokens` | Google Calendar OAuth tokens per tenant |
| `slack_tokens` | Slack workspace tokens |
| `whatsapp_credentials` | Meta WhatsApp Business credentials |
| `whatsapp_log` | WhatsApp message audit log |
| `usage_logs` | Token/credit usage audit |

### 12.5 Billing Tables

| Table | Purpose |
|-------|---------|
| `credit_transactions` | All credit movements (purchase, consumption, allocation) |
| `usage_logs` | Per-request token usage detail |
| `model_credit_rates` | Credits per 1K tokens by model |
| `credit_alerts` | Low-credit notification log |

### 12.6 Onboarding Tables

| Table | Purpose |
|-------|---------|
| `service_onboarding` | Wizard step progress per service type |
| `unified_bot_onboarding` | Unified bot specific steps |

### 12.7 Admin Tables (Supabase migrations)

| Table | Purpose |
|-------|---------|
| `admin_users` | super_admin / admin / operator roles |
| `admin_audit_logs` | Privileged action audit |
| `tenant_flags`, `tenant_notes`, `tenant_tags` | Operator tooling |
| `tenant_status_history` | Account status changes |
| `platform_alerts` | System-wide alerts |
| `moderation_list`, `abuse_reports` | Content moderation |
| `system_settings` | Platform configuration |
| `api_key_rotations` | Key rotation history |

### 12.8 Schema Management

**Dual initialization approach:**
1. **Runtime DDL** in `backend/db_config.py` — `init_conversation_table()` creates core tables on startup
2. **SQL migrations** in `backend/sql/` — additive migrations for RLS, admin layer, billing hardening

**Production requirement:** Run `backend/run_migrations.py` or apply `all_sql_migrations_combined.sql` in Supabase SQL editor before relying on admin features.

---

## 13. API Reference

### 13.1 Authentication

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/auth/register` | Create account |
| POST | `/auth/login` | Email/password login |
| POST | `/auth/logout` | Invalidate session |
| GET | `/auth/me` | Current tenant profile |
| PUT | `/auth/profile` | Update profile |
| POST | `/auth/social-login` | Google OAuth callback handler |
| POST | `/auth/onboarding/step` | Update onboarding progress |

### 13.2 Tenant Management

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET/POST | `/api/tenant/bot-config` | Read/update bot configuration |
| GET | `/api/tenant/features` | List feature flags |
| POST | `/api/tenant/features/{feature}/toggle` | Enable/disable feature |
| GET | `/api/tenant/credits` | Credit balance summary |
| POST | `/tenant/api-key/regenerate` | Rotate API key |
| POST | `/tenant/clear-cache` | Invalidate Redis reply cache |

### 13.3 Knowledge Base

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/tenant/knowledge` | List uploaded documents |
| POST | `/tenant/knowledge/upload` | Upload document |
| DELETE | `/tenant/knowledge/{filename}` | Remove document |
| POST | `/api/scraper/start` | Start website scrape job |
| GET | `/api/scraper/status/{job_id}` | Job progress |
| GET | `/api/scraper/history` | Past scrape jobs |
| POST | `/api/scraper/rescrape/{job_id}` | Re-run scrape |
| DELETE | `/api/scraper/knowledge-base` | Clear all scraped content |

### 13.4 Conversations & Leads

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/tenant/conversations` | List chat sessions |
| POST | `/tenant/conversations/{id}/summarize` | AI summary |
| GET | `/api/tenant/leads` | Captured leads |
| GET | `/api/tenant/meetings` | Scheduled meetings |

### 13.5 Analytics

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/tenant/analytics/overview` | Dashboard summary |
| GET | `/api/tenant/analytics/conversations-over-time` | Time series |
| GET | `/api/tenant/analytics/leads-over-time` | Lead trends |
| GET | `/api/tenant/analytics/top-topics` | Popular topics |
| GET | `/api/tenant/analytics/heatmap` | Activity heatmap |

### 13.6 Billing & Wallet

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/billing/payg-config` | Credits per rupee |
| POST | `/api/billing/buy-credits` | Create Razorpay order |
| POST | `/api/billing/verify-payment` | Confirm payment |
| GET | `/api/billing/transactions` | Transaction history |
| GET | `/api/wallet/balance` | Wallet balances |
| POST | `/api/wallet/allocate` | Allocate credits to bot |
| POST | `/api/wallet/deallocate` | Return credits to pool |
| POST | `/api/wallet/unpause-bot` | Resume paused bot |

### 13.7 Bot API (LangGraph — via `/bot-api` prefix)

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/chat` | API Key | Synchronous chat |
| POST | `/chat/stream` | API Key | SSE streaming chat |
| GET | `/tenant/bot-config` | API Key | Public bot config |
| POST | `/tts/stream` | API Key | Text-to-speech stream |
| WS | `/ws/chat/{session_id}` | API Key | Real-time chat |
| WS | `/ws/voice-call/{session_id}` | API Key | Voice conversation |
| GET | `/health` | None | Health check |
| GET | `/ready` | None | Readiness probe |

### 13.8 WebSockets

| Endpoint | Purpose |
|----------|---------|
| `/ws/admin/{tenant_id}` | Admin live monitoring |
| `/ws/chat/{session_id}` | Human handoff chat relay |

### 13.9 Super Admin

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/super/tenants` | List all tenants |
| POST | `/super/tenants` | Create tenant |
| PATCH | `/super/tenants/{id}` | Update tenant |
| DELETE | `/super/tenants/{id}` | Delete tenant |
| POST | `/super/tenants/{id}/topup` | Manual credit top-up |
| GET/POST | `/super/models/*` | Global/tenant model config |

---

## 14. Frontend Application

### 14.1 Route Map

| Route | Page | Auth Required |
|-------|------|---------------|
| `/` | Marketing landing | No |
| `/login`, `/register` | Authentication | No |
| `/onboarding/profile` | Profile setup | Yes |
| `/dashboard` | Dashboard home | Yes |
| `/dashboard/home` | Overview widgets | Yes |
| `/dashboard/services` | Service selection | Yes |
| `/dashboard/website` | Website bot config | Yes |
| `/dashboard/whatsapp` | WhatsApp bot config | Yes |
| `/dashboard/combined` | Unified bot dashboard | Yes |
| `/dashboard/knowledge` | Knowledge base manager | Yes |
| `/dashboard/conversations` | Conversation list | Yes |
| `/dashboard/conversations/[id]` | Conversation detail | Yes |
| `/dashboard/leads` | Lead management | Yes |
| `/dashboard/analytics` | Analytics charts | Yes |
| `/dashboard/integrations` | OAuth connections | Yes |
| `/dashboard/billing` | Credit purchase | Yes |
| `/dashboard/api-keys` | API key management | Yes |
| `/dashboard/settings` | Account settings | Yes |
| `/dashboard/profile` | Profile editor | Yes |
| `/dashboard/onboarding` | Service wizard | Yes |
| `/dashboard/onboarding/unified` | Unified bot wizard | Yes |

### 14.2 Key Components

| Component | Purpose |
|-----------|---------|
| `WebsiteBotDashboard.tsx` | Website bot configuration UI |
| `WhatsAppBotDashboard.tsx` | WhatsApp setup and monitoring |
| `UnifiedBotDashboard.tsx` | Combined channel management |
| `CreditManager.tsx` | Wallet balance and allocation |
| `CreditAllocationModal.tsx` | Per-bot credit assignment |
| `FrostyEngineHero.tsx` | Marketing hero animation |
| `Chatbot.tsx` | In-dashboard chat preview |

### 14.3 State Management

- **Auth:** JWT in `localStorage`, validated via `GET /auth/me` on dashboard load
- **Tenant context:** `TenantProvider` in `dashboard/_shared/index.tsx`
- **No global state library** — component-level state + Axios calls

---

## 15. Embeddable Widget

### 15.1 Installation

```bash
# Automated setup
npx @frostrek/widget init

# Manual
npm install @frostrek_ai/widget lucide-react
```

### 15.2 Required Environment Variables

| Variable | Example |
|----------|---------|
| `NEXT_PUBLIC_FROSTY_BOT_ID` | `bot_abc123` |
| `NEXT_PUBLIC_FROSTY_API_KEY` | `frosty_xYz12345_secret` |
| `NEXT_PUBLIC_FROSTY_API_URL` | `https://frostyagent.com/bot-api` |
| `NEXT_PUBLIC_FROSTY_WS_URL` | `wss://frostyagent.com/bot-api` |

### 15.3 Widget Props

```tsx
<FrostyWidget
  apiKey="frosty_..."
  botId="bot_..."
  apiUrl="https://frostyagent.com/bot-api"
  botName="Support Bot"
  botTagline="Online & Ready"
  channel="website"
  theme="auto"  // "light" | "dark" | "auto"
/>
```

### 15.4 Widget Capabilities

- Streaming text responses (SSE)
- WebSocket fallback for real-time mode
- Voice input (microphone → Deepgram)
- TTS output (ElevenLabs/Cartesia)
- Human handoff indicator
- Glassmorphism UI with light/dark/auto themes
- Mobile-responsive chat panel

### 15.5 Legacy Embed

`backend/static/widget.js` provides a script-tag embed alternative. Dashboard generates snippet via `widgetSnippetCode.ts` and `GET /download-widget`.

---

## 16. Admin & Operator Features

### 16.1 Admin Panels

| Panel | URL | Access |
|-------|-----|--------|
| Admin HTML | `/admin.html` | ADMIN_KEY |
| Super Admin HTML | `/super_admin.html` | SUPER_ADMIN_KEY |

### 16.2 Admin Capabilities

- View all tenant conversations and messages
- Live stream monitoring per tenant
- Session takeover and release
- Handoff event logs
- Tenant plan modification
- Global/per-tenant LLM model configuration
- Manual credit top-up

### 16.3 Operator Tables (Supabase RLS)

- Flag tenants for review
- Add internal notes and tags
- Track status history
- Moderation list management
- Abuse report handling

---

## 17. Compliance & Security

### 17.1 Compliance Endpoints (LangGraph)

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/compliance/gdpr/export/{session_id}` | Export user data |
| DELETE | `/compliance/gdpr/delete/{session_id}` | Right to erasure |
| GET | `/compliance/audit-trail` | Action audit log |
| GET/POST | `/compliance/consent/{session_id}` | Consent management |
| GET/POST | `/compliance/retention-policy` | Data retention rules |
| POST | `/compliance/retention-cleanup` | Execute retention purge |
| GET | `/compliance/circuit-breakers` | Rate limit / abuse protection status |

### 17.2 Security Practices

| Area | Implementation |
|------|----------------|
| Password storage | bcrypt hashing |
| API keys | Cryptographic random generation |
| CORS | Configured per environment in `config.py` |
| Input sanitization | NUL byte stripping before PostgreSQL insert |
| PII in logs | Email/phone masking helpers |
| Webhook verification | Meta hub.verify_token validation |
| Payment verification | Razorpay signature validation |

### 17.3 Security Recommendations

> **Critical:** Ensure `.env` files are never committed to version control. Use a secrets manager (AWS Secrets Manager, GitHub Encrypted Secrets) for production credentials. Rotate any keys that have been exposed in the repository.

---

## 18. Configuration Reference

### 18.1 Backend Environment Variables

| Variable | Required | Purpose |
|----------|----------|---------|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `OPENAI_API_KEY` | Yes | Primary LLM provider |
| `GEMINI_API_KEY` | Yes | Embeddings + Gemini models |
| `JWT_SECRET` | Yes | Token signing |
| `REDIS_URL` | No | Cache/broker (defaults to redis://redis:6379 in Docker) |
| `ENVIRONMENT` | No | development / production |
| `FRONTEND_URL` | Yes | CORS + redirect base |
| `BASE_URL` | Yes | Public API base URL |
| `GOOGLE_CLIENT_ID/SECRET` | For Calendar | OAuth credentials |
| `SLACK_CLIENT_ID/SECRET` | For Slack | OAuth credentials |
| `RAZORPAY_KEY_ID/SECRET` | For billing | Payment gateway |
| `SMTP_HOST/PORT/USER/PASSWORD` | For email | Transactional email |
| `TWILIO_ACCOUNT_SID/AUTH_TOKEN` | For SMS | Phone OTP |
| `META_APP_ID/SECRET` | For WhatsApp/Social | Meta platform |
| `WHATSAPP_VERIFY_TOKEN` | For webhooks | Meta verification |
| `SUPER_ADMIN_KEY` | For admin | Platform admin auth |
| `FREE_TRIAL_CREDITS` | No | Signup bonus (default: 10000) |
| `CREDITS_PER_RUPEE` | No | PAYG rate |
| `ELEVENLABS_API_KEY` | For TTS | Voice output |
| `DEEPGRAM_API_KEY` | For voice | Speech-to-text |
| `GROQ_API_KEY` | No | Optional fast inference |

### 18.2 Frontend Environment Variables

| Variable | Purpose |
|----------|---------|
| `NEXT_PUBLIC_API_URL` | Public backend URL |
| `NEXT_PUBLIC_BOT_URL` | Bot API URL for client |
| `NEXT_PUBLIC_WS_URL` | WebSocket URL |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key |
| `NEXT_PUBLIC_RAZORPAY_KEY_ID` | Client-side Razorpay |
| `BACKEND_URL` | Internal SSR rewrite target |

### 18.3 Docker Compose Overrides

The `x-prod-urls` anchor in `docker-compose.yml` forces production URLs regardless of local `.env` values:

```yaml
FRONTEND_URL: https://frostyagent.com
BASE_URL: https://frostyagent.com/api
GOOGLE_REDIRECT_URI: https://frostyagent.com/api/auth/google/callback
```

---

## 19. Local Development

### 19.1 Prerequisites

- Docker & Docker Compose
- Node.js 20+ (for frontend development outside Docker)
- Python 3.11+ (for backend/langgraph development outside Docker)
- Supabase project with PostgreSQL + pgvector extension
- API keys: OpenAI, Gemini (minimum)

### 19.2 Quick Start (Docker)

```bash
cd Frosty-Saas

# Create env files
cp backend/.env.example backend/.env        # if example exists
cp frosty-langgraph/.env.example frosty-langgraph/.env
cp frontend/.env.local.example frontend/.env.local

# Start all services
docker compose up --build

# Access
# Frontend:  http://localhost:4011
# Backend:   http://localhost:8010
# LangGraph: http://localhost:8012
```

### 19.3 Development Without Docker

```bash
# Terminal 1: Redis
redis-server

# Terminal 2: Backend
cd backend && pip install -r requirements.txt
uvicorn app:app --reload --port 8000

# Terminal 3: LangGraph
cd frosty-langgraph && pip install -r requirements.txt
uvicorn bot_api:app --reload --port 8001

# Terminal 4: Celery Worker
cd frosty-langgraph
celery -A services.scraper_worker:celery_app worker --loglevel=info

# Terminal 5: Frontend
cd frontend && npm install && npm run dev
```

### 19.4 Database Setup

1. Create Supabase project
2. Enable `vector` extension
3. Set `DATABASE_URL` in backend and langgraph `.env`
4. Start backend (runtime DDL creates core tables)
5. Run migrations: `python backend/run_migrations.py`

---

## 20. Deployment & CI/CD

### 20.1 Production Infrastructure

| Component | Detail |
|-----------|--------|
| Host | AWS EC2 (single instance) |
| Domain | frostyagent.com |
| SSL | Certbot / Let's Encrypt |
| Proxy | Nginx |
| Orchestration | Docker Compose |

### 20.2 CI/CD Pipeline

**File:** `.github/workflows/deploy.yml`

**Trigger:** Push to `production` branch (or manual `workflow_dispatch`)

**Gate:** Conventional commit message format (`feat:`, `fix:`, etc.) or merge commit

**Deploy steps:**
1. SSH to EC2
2. `git reset --hard origin/production`
3. Sequential Docker builds (backend → langgraph → frontend) to prevent OOM
4. `docker compose up -d --remove-orphans` (minimal downtime swap)
5. Prune dangling images

**Required GitHub Secrets:**
- `EC2_HOST`
- `EC2_USER`
- `EC2_SSH_KEY`

### 20.3 Nginx Configuration

```
/api/*     → 127.0.0.1:8010  (backend, with WebSocket upgrade)
/bot/*     → 127.0.0.1:8012  (langgraph direct, optional)
/*         → 127.0.0.1:4011  (frontend, handles /bot-api rewrites)
```

### 20.4 Deployment Checklist

- [ ] `.env` files on server with production secrets (not in git)
- [ ] `NEXT_PUBLIC_API_URL` points to `https://frostyagent.com/api`
- [ ] Supabase migrations applied
- [ ] Nginx config installed and SSL active
- [ ] Meta webhook URL registered: `https://frostyagent.com/webhook/whatsapp`
- [ ] Google OAuth redirect URIs updated for production domain
- [ ] Razorpay webhook URL configured (if using webhooks)
- [ ] Redis container healthy
- [ ] Health checks pass: `/health` on backend and langgraph

---

## 21. Operational Considerations

### 21.1 Known Architecture Characteristics

| Item | Detail | Recommendation |
|------|--------|----------------|
| Large monolith | `backend/app.py` is ~6,500 lines | Consider extracting routers incrementally |
| Dual schema init | Runtime DDL + SQL migrations | Document which tables come from which source |
| Multiple auth paths | JWT, API key, admin key, Supabase | Maintain auth matrix per endpoint |
| Nginx path duality | `/bot-api` (via Next.js) and `/bot/` (direct) | Standardize in ops documentation |
| No CI tests | Deploy gate is commit message only | Add lint/test stage before deploy |

### 21.2 Monitoring Points

| Check | Endpoint | Expected |
|-------|----------|----------|
| Backend health | `GET /health` | 200 OK |
| Bot engine health | `GET /bot-api/health` | 200 OK |
| Bot readiness | `GET /bot-api/ready` | 200 OK (DB + Redis connected) |
| Container status | `docker compose ps` | All services Up |
| Celery worker | Worker logs | Processing scrape tasks |

### 21.3 Scaling Considerations

Current architecture is **single-instance**. For horizontal scaling:
- LangGraph: Increase `--workers` in uvicorn command
- Celery: Add more worker containers
- Redis: Move to managed Redis (ElastiCache)
- Database: Supabase handles connection pooling via pooler (port 6543)
- Frontend: Stateless — can run multiple instances behind load balancer

### 21.4 Backup & Recovery

- **Database:** Supabase automated backups (configure retention in Supabase dashboard)
- **Knowledge base:** Stored in PostgreSQL — included in DB backups
- **Redis:** Ephemeral cache — no backup needed
- **Code:** Git repository on GitHub

---

## 22. Glossary

| Term | Definition |
|------|------------|
| **Tenant** | A business account using the platform |
| **Bot** | An AI agent instance (website, whatsapp, unified) |
| **Session** | A single conversation thread with unique `session_id` |
| **RAG** | Retrieval-Augmented Generation — grounding LLM responses in knowledge base |
| **Credit** | Internal currency unit for LLM inference consumption |
| **Handoff** | Transfer of conversation from AI to human agent |
| **PAYG** | Pay-as-you-go billing model |
| **Widget** | Embeddable chat UI for customer websites |
| **LangGraph** | Framework for building stateful AI agent workflows |
| **pgvector** | PostgreSQL extension for vector similarity search |
| **SSE** | Server-Sent Events — streaming protocol for chat responses |

---

## Document History

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 1.0 | July 2026 | Tech Lead | Initial comprehensive technical report |

---

*This document reflects the codebase state as of July 2026. For deployment-specific runbooks, see `AWS_DEPLOYMENT_GUIDE.md`. For widget integration, see `frosty-widget/README.md`.*
