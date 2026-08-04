# Architecture Patterns

**Domain:** Multi-tenant AI Chatbot
**Researched:** 2026-03-25

## Recommended Architecture

- **React/Next.js UI**: Handles client state, social auth login flows.
- **FastAPI Backend**: Acts as proxy and main business logic controller.
- **LangGraph Microservice**: Runs agentic workflows independently for durability, connecting through HTTP/gRPC.
- **PostgreSQL**: Central state persistence.

### Component Boundaries
| Component | Responsibility | Communicates With |
|-----------|---------------|-------------------|
| Next.js | Presentation, Auth | User, FastAPI |
| FastAPI | App routing, logic | NextJS, LangGraph, Supabase |
| LangGraph Node | LLM orchestration | APIs, FastAPI |

## Patterns to Follow

### Pattern 1: Proxy Dual-URLs for Frontend/API
**What:** Manage CORS local-host vs prod.
**When:** Routing requests from Next.js.

## Anti-Patterns to Avoid

### Anti-Pattern 1: Hardcoding Model Paths
**Why bad:** Leads to fallback failures.
**Instead:** Dynamically handle provider/model mismatches with explicit fallbacks.
