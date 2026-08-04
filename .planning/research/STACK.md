# Technology Stack

**Project:** Frosty Bot
**Researched:** 2026-03-25

## Recommended Stack

### Core Framework
| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| Next.js | 15+ | Web Frontend | Strong server components and middleware for session auth. |
| FastAPI | 0.110+ | Backend API | Fast asynchronous python endpoint serving with Pydantic typing. |
| LangGraph | latest | Agent Orchestration | Multi-step agent states, human-in-loop capabilities. |

### Database
| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| Supabase (PostgreSQL) | v2+ | DB & Auth | RLS, Edge functions, out-of-the-box social auth. |

### Infrastructure
| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| Docker | 24+ | Containerization | Local parity with production, easy scaling. |
| Nginx | latest | Proxying | Resolving CORS and dual-url environments natively. |

### Supporting Libraries
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| slack-sdk | 3.0+ | Slack Integ | Managing app mention and bot logic. |
| google-auth | latest | Auth/Calendar | When interacting with user GWS resources. |

