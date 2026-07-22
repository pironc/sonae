# Deep-Dive Engineering README — Spec & Template (Agent Briefing)

> **Purpose of this file.** This is a faithful capture of the *"Deep-Dive Engineering
> Project README Specification & Template"* PDF, provided as input for the **next agent**.
> The task it sets up: produce a production-grade, deep-dive `README.md` for **Talos** that
> follows this specification. Treat the template below as the required structure; fill every
> section with real Talos facts (see `CLAUDE.md`, `HANDOFF.MD`, `README.md`), never
> placeholders. Where the template lists example technologies (Redis, PostgreSQL, Next.js,
> etc.), **substitute Talos's actual stack** — do not invent components Talos doesn't have.

---

## 1. Architectural Philosophy & Value Proposition

When presenting complex personal or open-source software systems to technical recruiters,
senior architects, or AI development assistants like Claude, **surface-level documentation is
insufficient**. Adopting a *depth-over-breadth* approach demonstrates mastery of core software
engineering concepts — system architecture, caching strategies, state management,
containerized deployments, and performance optimization.

Comprehensive documentation demonstrates:

- **System-Level Understanding** — Moves beyond simple CRUD mechanics into distributed data
  flow, asynchronous processing, and state synchronization.
- **Engineering Trade-offs** — Explains explicit technical choices (e.g., SQL vs. NoSQL, Redis
  caching layers, Docker orchestration) and the trade-offs made during development.
- **Contextual Density for LLMs** — Provides structured, unambiguous context that lets AI
  assistants analyze the codebase, generate precise refactoring suggestions, or write
  unit/integration tests without hallucinating assumptions.

---

## 2. Production-Grade Markdown README Template

Raw Markdown structure to copy into the repository's `README.md` (or feed to Claude as a
system-context prompt):

```markdown
# [Project Name]: [Short Punchy Subtitle / Tagline]

## 📌 Executive Summary
Provide a 2–3 sentence overview of what the application does, the core problem it solves,
and the primary technical challenge addressed (e.g., offline spatial graph routing,
real-time cache synchronization).

---

## 🛠 Tech Stack & Core Dependencies

| Layer | Technology | Primary Function / Rationale |
| :--- | :--- | :--- |
| **Frontend / UI** | React / Next.js / TypeScript | Component-based render logic & strict type safety |
| **State Management** | Redux Toolkit / Context API | Global app state, client-side caching & optimistic UI |
| **Backend API** | Node.js / Go / Python FastAPI | Asynchronous request processing & REST/gRPC endpoints |
| **Database** | PostgreSQL / MongoDB | Persistent store, indexing, spatial/relational queries |
| **Caching Layer** | Redis | In-memory data store for query caching & rate limiting |
| **DevOps / Infrastructure** | Docker, AWS / GCP, GitHub Actions | Containerization, CI/CD pipeline automation & deployment |

---

## 🏗 System Architecture & Data Flow

### Architecture Diagram Overview
```
[ Client / Web App ] <--- HTTP/WebSocket ---> [ API Gateway / Reverse Proxy ]
                                                        |
                                          +-------------+-------------+
                                          |                           |
                                  [ Primary Service ]         [ Cache / Worker ]
                                          |                           |
                                  [( PostgreSQL DB )]         [( Redis / Queue )]
```

### Key Architectural Decisions
- **Data Pipeline:** Describe how requests move from client input through validation,
  processing, caching, and persistence.
- **State Synchronization:** Explain how local state mirrors backend state, handling latency
  or offline modes.
- **Caching Strategy:** Detail cache invalidation rules (e.g., TTL, write-through vs.
  cache-aside) and cache hit ratios.

---

## 🚀 Key Features & Engineering Deep-Dives

### 1. [Feature Name, e.g., Real-Time Route Calculation / Spatial Graph Search]
- **Problem:** Describe the complexity or bottleneck encountered.
- **Implementation:** Detail algorithm choice, data structures used, and complexity
  (e.g., Dijkstra/A* on spatial graphs, O(N log N)).
- **Optimization:** Highlight how performance was improved (e.g., spatial indexing,
  memoization, lazy loading).

### 2. [Feature Name, e.g., Asynchronous Job Processing & Caching]
- **Problem:** Handling heavy background calculations without blocking HTTP worker threads.
- **Implementation:** Integrated Redis queue with dedicated worker instances.

---

## ⚡ Performance Benchmarks & Metrics
- **Latency:** Average API response time reduced from `X ms` to `Y ms` via Redis query caching.
- **Throughput:** System tested to sustain `N` concurrent connections using load testing tools
  (e.g., k6, Locust).
- **Bundle / Payload Size:** Optimized frontend bundle size via code-splitting and dynamic
  imports.

---

## 📦 Getting Started & Local Development

### Prerequisites
- Docker & Docker Compose
- Node.js (v18+) / Python (3.10+)

### Setup Instructions
1. **Clone the repository:**
   ```bash
   git clone https://github.com/username/project-name.git
   cd project-name
   ```
2. **Configure Environment Variables:**
   ```bash
   cp .env.example .env
   # Populate required API keys and database credentials
   ```
3. **Run via Docker Compose:**
   ```bash
   docker-compose up --build
   ```
4. **Run Test Suite:**
   ```bash
   npm test # or pytest / cargo test
   ```

---

## 🛡 Security & Edge Case Handling
- **Authentication & Authorization:** Session cookies + optional OAuth2 (Talos: Postgres
  sessions under `/api/auth`, optional Google; not JWT refresh rotation).
- **Rate Limiting:** IP-based token bucket implementation in Redis to prevent API abuse.
- **Error Boundaries & Resilience:** Fallback mechanics for network failures or third-party
  API outages.

---

## 🛣 Roadmap & Technical Debt
- [ ] Implement WebSocket support for live updates.
- [ ] Add end-to-end integration test suite using Playwright.
- [ ] Refactor legacy database queries to utilize multi-column indices.
```

---

## 3. Detailed Component Breakdown

| README Section | Target Content & Focus | Engineering Concept Demonstrated |
| :--- | :--- | :--- |
| **Executive Summary** | Problem statement, target user domain, high-level solution. | Product clarity & concise domain framing. |
| **Tech Stack Rationale** | Why each technology was selected over alternatives. | Architectural awareness & tool evaluation. |
| **Architecture & Data Flow** | System diagrams, caching layer, database schema design. | Distributed systems, caching, persistent storage. |
| **Feature Deep-Dives** | Specific complex algorithms, memory/time complexity, optimizations. | Data structures, algorithms, bottleneck solving. |
| **Benchmarks & Metrics** | Latency metrics, memory footprint, concurrency limits. | Empirical testing & performance tuning. |
| **DevOps & Deployment** | Docker Compose, CI/CD, deployment platforms (AWS/GCP). | Production readiness, automation, environment isolation. |

---

## 4. Best Practices for Sharing with Claude

When passing this README format (or a populated version) to Claude or other LLMs for
assistance, follow these guidelines to maximize response quality:

1. **Provide System Context First** — Paste the complete README at the top of your prompt under
   a `# Project Context` header so Claude understands the architecture before reading code
   snippets.
2. **Specify Target Areas for Code Generation** — Ask Claude to focus on specific architectural
   layers defined in the README (e.g., *"Based on the Redis caching strategy in Section 3, draft
   the middleware function for Express/FastAPI"*).
3. **Request Trade-off Analysis** — Ask Claude to evaluate the architecture against specific edge
   cases (e.g., *"Review Section 3 of my README and identify potential single points of failure
   under 10,000 concurrent requests"*).

---

## Applying this to Talos (guidance for the next agent)

Talos's real stack differs from the template's generic examples — map the template onto what
actually exists, and omit rows/sections that don't apply rather than fabricating them:

- **Frontend:** React + TypeScript + Vite (MapLibre GL, MapTiler Outdoor basemap). No Next.js,
  no Redux (local React state).
- **Backend:** Python **FastAPI**, fully async.
- **Inference layer:** pluggable `InferenceProvider` — Ollama (default), Anthropic, OpenAI,
  Gemini — with a single structured-output `ChatTurn` schema.
- **Routing layer:** pluggable `RoutingProvider` — Valhalla (default, hosted FOSSGIS) / ORS.
- **External data:** Open-Meteo (elevation + forecast), OSM/Overpass (access discovery),
  Nominatim (geocoding).
- **Persistence:** PostgreSQL backs accounts/sessions (`/api/auth`, session cookies).
  **No Redis, no message queue** — do not claim those.
- **Caching:** in-process TTL caches (e.g. Overpass 3 h TTL), *not* Redis. Describe honestly.
- **DevOps:** Docker Compose (`deploy.sh` / `dev.sh`), Ollama model bootstrap ordering. No CI/CD
  or cloud deploy is configured — mark those as roadmap, not existing.
- **Deep-dive candidates (genuine algorithmic substance):** Douglas-Peucker path
  downsampling, lapse-rate temperature correction, Tobler's hiking function for ETAs,
  geometry-first OSM route-candidate construction, single-batched Open-Meteo calls to dodge
  429 rate limits, checkpoint-index (not raw-coordinate) campsite grounding.
- **Benchmarks:** only cite numbers that can be measured or are already documented; otherwise
  frame as qualitative trade-offs. Do not invent latency/throughput figures.

Source the facts from `CLAUDE.md`, `HANDOFF.MD`, and the existing `README.md`.
