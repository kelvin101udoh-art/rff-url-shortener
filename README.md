# Velo — Production URL Shortener

> High-throughput URL shortening, weighted A/B traffic routing, and real-time click analytics — built with React (TypeScript), Node.js (Express), PostgreSQL, and Docker Compose.
>
> **Repository:** https://github.com/kelvin101udoh-art/rff-url-shortener
> **Local Stack:** Frontend `http://localhost:3000` · API & Redirects `http://localhost:8000`

## Table of Contents

- [Overview & Positioning](#overview--positioning)
- [Core Workflows](#core-workflows)
- [Caching & Redirect Invariants](#caching--redirect-invariants)
- [Tech Stack](#tech-stack)
- [System Architecture](#system-architecture)
- [Core API Endpoints](#core-api-endpoints)
- [Deliberate Trade-Offs](#deliberate-trade-offs)
- [Getting Started & Verification](#getting-started--verification)

## Overview & Positioning

Basic URL shorteners often break down under real-world operational needs: stale browser redirects mask paused links, uncached lookups hammer the database on hot slugs, and marketing teams lack campaign attribution or split-testing controls.

**Velo** is a production-minded URL shortener engineered around **fast cache-aside redirects**, **strict state invalidation**, and **clean operator UX** — runnable out of the box with a single `docker compose up --build`.

## Core Workflows

- **URL Shortening & Custom Aliases:** Auto-generates unique 8-character Base62 slugs backed by PostgreSQL `UNIQUE` constraints, with optional custom aliases (up to 12 chars), duplicate collision handling, and automatic `https://` normalization.
- **Lifecycle Controls:** Optional expiration timestamps, maximum click limits, and instant **Pause / Resume** toggles.
- **UTM Campaign Builder:** Cleanly appends `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, and `utm_content` parameters to destination URLs.
- **Weighted A/B Split Routing:** Route traffic from a single short link across Variant A and Variant B using a configurable percentage split.
- **Bulk Import:** Shorten up to 50 URLs in a single batch with a summary modal supporting one-click individual or batch copy.
- **Analytics & Diagnostics:** Real-time click tracking, SHA-256 anonymized unique visitor counts, 7-day click velocity, device/browser/referrer breakdowns, QR code generation, redirect health tracing, and CSV export.

## Caching & Redirect Invariants

| State / Event | System Behavior |
| :--- | :--- |
| **Hot Redirect (`GET /:slug`)** | Checks in-memory cache first; serves immediately on hit without a DB read. On miss, queries PostgreSQL, populates cache, and serves. |
| **Link Mutation (`PATCH` / `DELETE`)** | Immediately invalidates the slug in the in-memory cache and re-caches only if active. |
| **Paused / Expired Link (`410 Gone`)** | Returns `Cache-Control: no-store` so browsers never cache a paused state after the link is resumed. |
| **A/B Split Redirect (`302 Found`)** | Uses `302` with `Cache-Control: no-store, no-cache, must-revalidate` so browser caching never skews split percentages or click telemetry. |

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React, TypeScript, Vite, Tailwind CSS |
| **Backend** | Node.js, Express, TypeScript |
| **Database** | PostgreSQL 16, Knex.js (automated startup migrations) |
| **Performance** | In-memory cache-aside layer with live hit/miss telemetry |
| **Testing** | Vitest (backend unit & route tests) |
| **Infrastructure** | Docker & Docker Compose (root `.env` pre-configured) |

## System Architecture

```text
rff-url-shortener/
├── client/                  # React + TypeScript + Tailwind UI
├── server/                  # Express API, cache layer, redirect engine & Vitest suite
├── db/                      # Automated PostgreSQL schema migrations
├── docker-compose.yml       # Full-stack orchestration (db, db-migration, backend, frontend)
├── .env                     # Pre-configured local environment variables
└── README.md
```

```text
Client Request (GET /:slug)
       │
       ▼
In-Memory Cache ──(Hit)──► Check Active / Expiry / Cap ──► 302 Redirect (A/B Weighted)
       │                                                         │
     (Miss)                                                      ▼
       ▼                                                Async Click Telemetry
PostgreSQL (short_urls) ──► Populate Cache ─────────────► (IP Hash, UA, Referrer)
```

## Core API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/urls` | Create a shortened URL (custom alias, expiration, click cap, UTM, A/B split) |
| `POST` | `/api/urls/bulk` | Bulk-create up to 50 shortened URLs |
| `GET` | `/api/urls` | List all links with live cache hit/miss telemetry |
| `PATCH` | `/api/urls/:slug` | Update destination, title, expiration, click cap, or active status |
| `DELETE` | `/api/urls/:slug` | Delete a short link and invalidate cache |
| `GET` | `/:slug` | Cache-first redirect with A/B routing and click recording |
| `GET` | `/api/urls/:slug/analytics` | Fetch per-link click & visitor analytics |
| `GET` | `/api/analytics/overview` | Fetch workspace-wide aggregated analytics |
| `GET` | `/api/urls/:slug/trace` | Inspect destination redirect health and latency |

## Deliberate Trade-Offs

- **In-Memory Cache vs. External Redis:** Implemented a zero-dependency in-memory cache-aside layer to keep the Docker footprint lean and guarantee instant startup for reviewers. The cache interface (`server/src/services/cache.ts`) is isolated so it can be swapped for Redis in multi-instance production deployments without changing route logic.
- **Environment-Driven Display Domain:** Local development redirects through `http://localhost:8000` (`BASE_URL`) while displaying a clean branded domain (`velo.sh`) in the UI; production deployments switch domains via environment variables with zero code changes.

## Getting Started & Verification

1. **Start the full stack:**
   ```bash
   docker compose up --build
   ```
2. **Open the app:**
   - Frontend UI: `http://localhost:3000`
   - Backend API: `http://localhost:8000`
3. **Run backend tests & type checks:**
   ```bash
   cd server && npx tsc --noEmit && npm test
   ```
