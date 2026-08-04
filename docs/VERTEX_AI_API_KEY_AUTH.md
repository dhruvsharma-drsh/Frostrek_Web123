# Vertex AI without ADC or service-account JSON

How Frosty-Saas authenticates to **Vertex AI Gemini** using only an **API key** in environment variables — the same pattern used in production for chat, RAG, embeddings, and insights.

This is **not** Application Default Credentials (ADC), and **not** a downloaded `service_account.json` / `GOOGLE_APPLICATION_CREDENTIALS` file.

---

## 1. What we chose (and what we avoided)

| Approach | Used here? | Notes |
|----------|------------|--------|
| **Vertex + API key** (`genai.Client(vertexai=True, api_key=...)`) | **Yes** | Primary path when `VERTEX_API_KEY` is set |
| Service account JSON + `GOOGLE_APPLICATION_CREDENTIALS` | **No** | Not present anywhere in the repo |
| ADC (`gcloud auth application-default login`, GCE/GKE metadata) | **No** (active path) | Only the *fallback* constructor (project + location, no key) would use ADC — we do not rely on that |
| Gemini Developer API only (`genai.Client(api_key=...)` with `USE_VERTEX=false`) | Optional | Supported in code, not the default |

**Why this works:** Google’s `google-genai` SDK supports Vertex “Express” / API-key auth. You pass `vertexai=True` and an API key. The SDK authenticates with that key; it does not look for a JSON key file or ADC when the key branch is taken.

**SDK rule we follow:** API key and `project`/`location` are **mutually exclusive** on the client constructor. When using a key, we do **not** pass `project=` / `location=` into `genai.Client(...)`.

---

## 2. Environment variables

Set the same variables on **backend** and **frosty-langgraph** (both services call Gemini).

| Variable | Required for our path | Purpose |
|----------|----------------------|---------|
| `USE_VERTEX` | Yes (`true`) | Route traffic through Vertex (`vertexai=True`) |
| `VERTEX_API_KEY` | **Yes** (primary) | Auth secret (also accepts `GEMINI_API_KEY` as alias) |
| `VERTEX_API_KEY_FALLBACK` | Optional | Second Vertex API key — same auth mode; used automatically if primary fails |
| `VERTEX_MODEL` | Recommended | Default model, e.g. `gemini-3.5-flash` |
| `VERTEX_PROJECT_ID` | Optional | Used only if **no** API key (ADC fallback) |
| `VERTEX_LOCATION` | Optional | Default `us-central1`; ADC fallback only |

Example (do **not** commit real keys):

```env
USE_VERTEX=true
VERTEX_API_KEY=your-primary-vertex-api-key
VERTEX_API_KEY_FALLBACK=your-fallback-vertex-api-key
VERTEX_PROJECT_ID=your-gcp-project-id
VERTEX_LOCATION=us-central1
VERTEX_MODEL=gemini-3.5-flash
```

### Fallback behavior

Both keys use the **same** pattern: `genai.Client(vertexai=True, api_key=...)`.

1. Calls go through `get_genai_client()` in `services/llm_client.py`.
2. If only the primary is set → single client (unchanged).
3. If `VERTEX_API_KEY_FALLBACK` is also set → a thin proxy tries **primary**, then on auth/quota/5xx errors retries with **fallback**.
4. Alias accepted: `VERTEX_FALLBACK_API_KEY`.

Leave `VERTEX_API_KEY_FALLBACK=` empty until you have a second key — no behavior change.

### Key type warning

The key must be **Vertex-compatible** (Vertex Express / Vertex API key).

A normal Gemini Developer key (`AIza…`) often fails on Vertex with errors like `ACCESS_TOKEN_TYPE_UNSUPPORTED` / 401. That is an auth product mismatch, not a bug in our client factory.

---

## 3. Where configuration is loaded

**LangGraph** — `frosty-langgraph/config.py`:

```python
self.VERTEX_API_KEY = os.getenv("VERTEX_API_KEY", "") or os.getenv("GEMINI_API_KEY", "")
self.VERTEX_PROJECT_ID = os.getenv("VERTEX_PROJECT_ID", "") or os.getenv("VERTEX_PROJECT", "")
self.VERTEX_LOCATION = os.getenv("VERTEX_LOCATION", "us-central1")
self.VERTEX_MODEL = os.getenv("VERTEX_MODEL") or os.getenv("GEMINI_MODEL", "gemini-3.5-flash")
self.USE_VERTEX = _env_bool("USE_VERTEX", default=True)
```

**Backend** — `backend/config.py` (same fields).

On langgraph import, `_bootstrap_vertex_env()` mirrors settings into process env so libraries that read Google env vars still see them:

```python
os.environ.setdefault("GOOGLE_API_KEY", settings.VERTEX_API_KEY)
os.environ.setdefault("GEMINI_API_KEY", settings.VERTEX_API_KEY)
os.environ.setdefault("GOOGLE_GENAI_USE_VERTEXAI", "true")
# project/location set for tooling; NOT passed into Client when api_key is used
os.environ.setdefault("GOOGLE_CLOUD_PROJECT", settings.VERTEX_PROJECT_ID)
os.environ.setdefault("GOOGLE_CLOUD_LOCATION", settings.VERTEX_LOCATION)
```

---

## 4. Central client factory (the core pattern)

**Files:**

- `frosty-langgraph/services/llm_client.py`
- `backend/services/llm_client.py`

### Auth branching (exact behavior)

```text
if USE_VERTEX:
    if VERTEX_API_KEY:
        → genai.Client(vertexai=True, api_key=VERTEX_API_KEY)   ← OUR PATH
    elif VERTEX_PROJECT_ID:
        → genai.Client(vertexai=True, project=..., location=...) ← ADC fallback (unused when key set)
    else:
        → raise RuntimeError
else:
    → genai.Client(api_key=VERTEX_API_KEY)  # Gemini Developer API
```

Implementation (langgraph; backend is equivalent):

```python
from google import genai
from config import settings

def get_genai_client() -> genai.Client:
    if settings.USE_VERTEX:
        api_key = settings.VERTEX_API_KEY or None
        project = settings.VERTEX_PROJECT_ID or None
        if api_key:
            # API key and project/location are mutually exclusive in google-genai.
            return genai.Client(vertexai=True, api_key=api_key)
        if project:
            return genai.Client(
                vertexai=True,
                project=project,
                location=settings.VERTEX_LOCATION or "us-central1",
            )
        raise RuntimeError(
            "USE_VERTEX is enabled but neither VERTEX_API_KEY nor VERTEX_PROJECT_ID is set"
        )

    api_key = settings.VERTEX_API_KEY
    if not api_key:
        raise RuntimeError("VERTEX_API_KEY is not configured")
    return genai.Client(api_key=api_key)
```

`is_llm_configured()` returns true when the key is present (or project id for the ADC fallback).

---

## 5. Actual runtime flow

```text
┌─────────────────────────────────────────────────────────────────┐
│  .env                                                           │
│  USE_VERTEX=true                                                │
│  VERTEX_API_KEY=...                                             │
└────────────────────────────┬────────────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│  config.Settings + _bootstrap_vertex_env()                      │
└────────────────────────────┬────────────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│  get_genai_client()                                             │
│  → google.genai.Client(vertexai=True, api_key=...)              │
└────────────────────────────┬────────────────────────────────────┘
                             │
          ┌──────────────────┼──────────────────┐
          ▼                  ▼                  ▼
   Chat / LangGraph     RAG embeddings    Backend upload /
   get_llm() injects    rag_engine.py     insights / scrape
   client into LC       scraper_worker    embed_content()
```

### 5.1 Startup pre-check (langgraph)

`frosty-langgraph/bot_api.py` calls `get_genai_client()` at startup and logs:

- `auth=api_key` when `VERTEX_API_KEY` is set  
- `auth=adc` only when the key is missing and project mode would be used  

With our env, you should always see **`auth=api_key`**.

### 5.2 Chat / LangChain path (how we “inject” Vertex)

Tenant LLMs are created in `frosty-langgraph/services/bot_config.py` → `get_llm()`:

1. Resolve tenant model (force Gemini; remap deprecated names).
2. If `USE_VERTEX`, remap model via `resolve_vertex_model()` when needed.
3. Construct LangChain `ChatGoogleGenerativeAI` (placeholder key allowed).
4. **Replace** the LangChain internal client with our Vertex key client:

```python
llm = ChatGoogleGenerativeAI(
    model=model_name,
    google_api_key=settings.VERTEX_API_KEY or "vertex-client-injected",
    temperature=temperature,
    streaming=True,
    convert_system_message_to_human=True,
    vertexai=False,  # real Vertex auth comes from injected client
)
object.__setattr__(llm, "client", get_genai_client())
return llm
```

Same injection pattern: `frosty-langgraph/tools/llm_tool.py`.

**Why inject?** LangChain’s flags alone don’t always match our Vertex+API-key setup. We build one correct `genai.Client` and force LangChain to use it.

### 5.3 Direct SDK callers (no LangChain)

These call `get_genai_client()` (or the same constructor) directly:

| Area | File(s) |
|------|---------|
| RAG / embeddings | `frosty-langgraph/services/rag_engine.py` |
| Scraper LLM | `frosty-langgraph/services/scraper_worker.py` |
| LLM proxy | `frosty-langgraph/llm_proxy.py` |
| AI insights | `backend/routes/ai_insights.py` |
| Knowledge upload embeddings | `backend/app.py` (knowledge upload path) |

Example embedding call pattern:

```python
client = get_genai_client()  # or inline Client(vertexai=True, api_key=...)
response = client.models.embed_content(
    model="gemini-embedding-001",
    contents=chunk,
    config=EmbedContentConfig(output_dimensionality=768),
)
```

---

## 6. How to implement the same way in a new service

Copy this checklist — it is exactly what Frosty does.

### Step 1 — Install SDK

```bash
pip install google-genai
# If using LangChain wrappers:
pip install langchain-google-genai
```

### Step 2 — Env

```env
USE_VERTEX=true
VERTEX_API_KEY=<vertex-compatible-key>
VERTEX_MODEL=gemini-3.5-flash
```

Do **not** set `GOOGLE_APPLICATION_CREDENTIALS`. Do **not** place a service-account JSON in the repo.

### Step 3 — One factory module

Create `services/llm_client.py` with `get_genai_client()` as above. Prefer **one** factory; never scatter ad-hoc clients with different auth modes.

### Step 4 — Call sites

- Prefer `client = get_genai_client()` then `client.models.generate_content(...)` / `embed_content(...)`.
- If using LangChain: construct `ChatGoogleGenerativeAI`, then  
  `object.__setattr__(llm, "client", get_genai_client())`.

### Step 5 — Verify

1. Process starts without asking for `gcloud` login.  
2. Logs show `auth=api_key` (if you copy our startup check).  
3. A generate/embed call succeeds.  
4. Confirm no `GOOGLE_APPLICATION_CREDENTIALS` in the environment.

---

## 7. What we intentionally do *not* do

- Download a GCP service-account JSON and point `GOOGLE_APPLICATION_CREDENTIALS` at it  
- Run `gcloud auth application-default login` as a runtime dependency  
- Pass `project=` + `api_key=` together into `genai.Client` (SDK rejects / ignores that pairing)  
- Store Vertex keys in the tenant DB (keys are **server env only**, shared across tenants)  
- Fall back to OpenAI when Vertex is missing (Gemini/Vertex only)

---

## 8. Troubleshooting

| Symptom | Likely cause |
|---------|----------------|
| `ACCESS_TOKEN_TYPE_UNSUPPORTED` / 401 | Developer (`AIza`) key used against Vertex — create a Vertex-compatible API key |
| `VERTEX_API_KEY is not configured` | Missing env on that service (backend vs langgraph each need their own `.env`) |
| Client built with project/location unexpectedly | `VERTEX_API_KEY` empty; code fell through to ADC path |
| Model not found on Vertex | Name exists on Gemini API but not Vertex region — see `resolve_vertex_model()` remap |
| LangChain still hits wrong endpoint | Forgot client injection; ensure `object.__setattr__(llm, "client", get_genai_client())` |

---

## 9. File map (source of truth)

| Role | Path |
|------|------|
| Env + bootstrap | `frosty-langgraph/config.py`, `backend/config.py` |
| Client factory | `frosty-langgraph/services/llm_client.py`, `backend/services/llm_client.py` |
| Chat LLM + injection | `frosty-langgraph/services/bot_config.py` (`get_llm`) |
| Tool LLM injection | `frosty-langgraph/tools/llm_tool.py` |
| Startup auth log | `frosty-langgraph/bot_api.py` |
| RAG | `frosty-langgraph/services/rag_engine.py` |
| Insights | `backend/routes/ai_insights.py` |
| Upload embeddings | `backend/app.py` (knowledge upload) |
| AI Insights | `backend/routes/ai_insights.py` → prefers `POST {BOT_API_URL}/internal/generate` on langgraph (same Vertex API-key client as chat); falls back to local `get_genai_client()` |
| Internal generate | `frosty-langgraph/bot_api.py` → `POST /internal/generate` (auth: `x-api-key: SUPER_ADMIN_KEY`) |

**Note:** Backend and langgraph each load their own `.env`. If AI Insights fails with `ACCESS_TOKEN_TYPE_UNSUPPORTED`, the backend `VERTEX_API_KEY` is invalid for Vertex Express — copy the working key from `frosty-langgraph/.env`, or keep langgraph running so Insights uses `/internal/generate`.

---

## 10. One-sentence summary

**Frosty talks to Vertex AI by setting `USE_VERTEX=true` and `VERTEX_API_KEY`, then always creating `google.genai.Client(vertexai=True, api_key=...)` in a shared factory — no service-account JSON and no ADC on the active path.**
