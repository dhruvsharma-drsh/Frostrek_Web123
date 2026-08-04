# Feature Landscape

**Domain:** Multi-tenant AI Chatbot
**Researched:** 2026-03-25

## Table Stakes
| Feature | Why Expected | Complexity | Notes |
|---------|--------------|------------|-------|
| Conversational Memory | context tracking across turns needed | Med | Handled by persistent LangGraph session_store. |
| Multi-tenant Auth | multiple orgs, separated data | High | Supabase RLS is critical here. |
| Basic Tools (Web/Docs) | bots must reference org KB | Med | Knowledge base ingestion components. |

## Differentiators
| Feature | Value Proposition | Complexity | Notes |
|---------|-------------------|------------|-------|
| Voice Input/TTS | Audio modality support | High | Requires robust byte handling to avoid crashes. |
| Calendar Integration | True scheduling capabilities | Med | OAuth token management per user. |
| Slack Integration | Meeting users where they are | High | Requires specific URL structures for event subscription. |

## Anti-Features
| Anti-Feature | Why Avoid | What to Do Instead |
|--------------|-----------|-------------------|
| Stateful Web Servers | Limits horizontal scaling | Store all session state in Supabase via LangGraph. |

