# Research Summary: Frosty Bot Project

**Domain:** Multi-tenant AI Chatbot Platform
**Researched:** 2026-03-25
**Overall confidence:** HIGH

## Executive Summary

The platform operates as a multi-tenant AI bot solution using LangGraph for agent orchestration, Supabase for authentication and persistence, Next.js for web endpoints, and FastAPI/Python for robust backend operations. Integrations span Slack, Google OAuth, and localized voice/calendar features.

## Key Findings

**Stack:** Next.js (web), FastAPI (API), LangGraph (Agent logic), Supabase (Auth/DB).
**Architecture:** Decoupled backend-frontend model, stateful LangGraph workflows with PostgreSQL storage, and dual-URL proxying.
**Critical pitfall:** CORS, state management during OAuth redirects, and provider model fallback compatibility.

## Implications for Roadmap

Based on research, suggested phase structure:
1. **Infrastructure & Auth** - Lay down Supabase, local proxy configs, and base Next/FastAPI structure.
2. **LangGraph State Machine** - Implement LLM tool handlers, voice, and TTS wrappers safely separated from raw HTTP logic.
3. **Integrations** - Slack/Google OAuth workflows needing careful dual-URL config.

**Research flags for phases:**
- Phase 2: Likely needs careful attention to LangGraph multipart byte issues.
- Phase 3: Requires OAuth callback origin state handling.

## Confidence Assessment

| Area | Confidence | Notes |
|------|------------|-------|
| Stack | HIGH | Validated against repository memory and common enterprise patterns. |
| Features | HIGH | Multi-modal tooling (voice/TTS/calendar) observed. |
| Architecture | MEDIUM | Event-driven architecture with external OAuth. |
| Pitfalls | HIGH | Specific local/production dev proxy snags are well-known. |

## Gaps to Address
- Load testing for voice/tts real-time endpoints.
