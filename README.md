# ShortLink — Enterprise URL Shortener & Campaign Analytics

A production-hardened, full-stack URL shortener built with **Node.js (Express + TypeScript)**, **React (Vite + Tailwind CSS)**, **PostgreSQL 16 (Knex)**, and **Docker Compose**.

## Quick Start (`docker compose up`)

1. Ensure `.env` exists in the repository root (provided in the repo).
2. Boot the entire stack (PostgreSQL 16, automatic Knex migrations, Express API, React/Vite frontend):
   ```bash
   docker compose up --build
   ```
3. Open the application:
   * **Frontend UI:** `http://localhost:3000`
   * **Backend API:** `http://localhost:8000`
   * **Health & Cache Telemetry:** `http://localhost:8000/health`

## Key Features

* **Core Shortening & Custom Slugs:** Cryptographically random 8-character URL-safe slugs with collision retry, plus validated custom slugs (`3–32` chars) with reserved-path protection and `409 Conflict` handling.
* **Smart A/B Split-Testing Links:** Split traffic across two destination URLs with a configurable percentage (e.g., 70/30), exposed via `X-AB-Variant: A|B` headers and tracked per variant in analytics.
* **Self-Destructing Links (Expiry + Max-Clicks Cap):** Optional expiration timestamps and maximum click caps enforced at both the LRU cache and PostgreSQL layers (`410 Gone`).
* **UTM Campaign Builder:** Safely merges `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, and `utm_content` without clobbering existing query parameters, with a live destination preview in the UI.
* **Bulk Shortening:** Create up to 50 short links in a single validated batch request (`POST /api/urls/bulk`).
* **Dynamic Link Management:** Edit destination URLs, titles, expiry, or click caps (`PATCH /api/urls/:slug`) and pause/resume links with immediate cache invalidation.
* **Real-Time Analytics:** Non-blocking `click_events` logging capturing referrer host, device type, browser, A/B variant, and GDPR-safe SHA-256 hashed visitor IPs for unique visitor counts and 7-day click trends.

## Performance & Caching Architecture

* **Cache-Aside LRU Layer (`LruUrlCache`):** Hot slugs are served directly from memory in O(1) time without touching PostgreSQL, returning `X-Cache: HIT` or `X-Cache: MISS` headers and live hit-rate telemetry.
* **Strict Consistency:** Cache TTL is capped at each link's `expires_at`, click caps evict entries in real time, and `PATCH`/`DELETE` operations invalidate cached keys immediately.
* **Non-Blocking Redirects:** `GET /:slug` issues a `302` redirect with `Cache-Control: no-store` immediately and records `click_events` asynchronously so database writes never add latency to the redirect path.
* **Horizontal Scaling Path:** `LruUrlCache` is isolated behind a clean service interface (`get`, `set`, `incrementClick`, `delete`) so it can be swapped for **Redis** across multi-instance deployments with zero route changes.

## Security Hardening

* `helmet` HTTP security headers, `x-powered-by` disabled, and `16kb` JSON payload limit.
* **SSRF & Loop Protection:** Blocks `localhost`, RFC1918 private IP ranges (`10.x`, `172.16-31.x`, `192.168.x`), link-local metadata IPs (`169.254.169.254`), embedded credentials (`user:pass@`), and self-shortening loops.
* **Sliding-Window Rate Limiter:** Protects creation endpoints with `429 Too Many Requests` + `Retry-After` headers and automatic stale-key pruning.
* **Observability & Ops:** `X-Request-Id` tracing header, live `SELECT 1` `/health` probe, and graceful `SIGTERM`/`SIGINT` database pool shutdown.

## API Reference

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/urls` | Create a short link (supports custom slug, expiry, max clicks, A/B URL, UTM) |
| `POST` | `/api/urls/bulk` | Bulk shorten up to 50 URLs with per-item error reporting |
| `GET` | `/api/urls` | List links with `search`, `status` (`active\|paused\|expired`), and `page`/`limit` |
| `GET` | `/api/urls/:slug` | Retrieve link metadata |
| `PATCH` | `/api/urls/:slug` | Dynamically update destination, title, status, expiry, or click cap |
| `DELETE` | `/api/urls/:slug` | Delete link and invalidate cache |
| `GET` | `/api/urls/:slug/analytics` | Total clicks, unique visitors, 7-day trend, A/B variants, devices, browsers, referrers |
| `GET` | `/:slug` | Cached `302` redirect with async analytics logging |
| `GET` | `/health` | Service health, DB connectivity, and LRU cache telemetry |

## Running Automated Tests

```bash
cd server
npx tsc --noEmit
npx vitest run
```
