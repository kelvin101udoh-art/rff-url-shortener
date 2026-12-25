# Velo — Production URL Shortener

A full-stack, enterprise-grade URL shortener built with **React (TypeScript)**, **Node.js (Express)**, **PostgreSQL**, and **Tailwind CSS**, fully containerized with Docker Compose.

## Key Features

- **URL Shortening & Custom Aliases:** Auto-generates unique Base62 short slugs with PostgreSQL `UNIQUE` constraints, optional custom aliases (up to 12 chars), and automatic `https://` normalization for bare domains.
- **Expiration & Click Limits:** Configure optional expiration timestamps and maximum click caps per link, plus instant Pause/Resume controls.
- **UTM Campaign Builder:** Append `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, and `utm_content` parameters cleanly to destination URLs.
- **A/B Split Routing:** Route traffic from a single short link across two destination variants using a configurable percentage split.
- **Bulk Import:** Shorten up to 50 URLs in a single batch with a summary modal supporting one-click individual or batch copy.
- **Performance & Caching Layer:** In-memory cache-aside layer for hot redirect lookups (`GET /:slug`) with live **Cache Hit Rate** telemetry (`hits / misses`) surfaced in the dashboard.
- **Analytics & Diagnostics:** Real-time click tracking, SHA-256 anonymized unique visitor counts, 7-day click velocity, device/browser/referrer breakdowns, link health/redirect tracing, QR code generation, and CSV export.

## Architecture & Performance

- **Cache-Aside Redirect Path:** `GET /:slug` checks the in-memory cache first. On a cache hit, the redirect executes immediately without a database read. On a miss, the record is fetched from PostgreSQL, cached in memory, and served. Mutations (`PATCH`, `DELETE`, pause/resume) invalidate the corresponding cache entry.
- **Database Schema:** Managed via automated migrations (`db-migration` service) on startup, enforcing slug uniqueness and relational click event logging.
- **Environment-Driven Domain:** Local development redirects through `http://localhost:8000` (`BASE_URL`), while production deployments can switch to any custom domain via environment variables with zero code changes.

## Quick Start (Docker)

1. Ensure the root `.env` file is present (all required defaults are configured for local Docker execution).
2. Start the entire stack (PostgreSQL, migrations, backend API, and frontend):

```bash
docker compose up --build
```

3. Open the application:
   - **Frontend UI:** `http://localhost:3000`
   - **Backend API & Redirects:** `http://localhost:8000`

## Core API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/urls` | Create a shortened URL (supports custom alias, expiration, UTM, A/B split) |
| `POST` | `/api/urls/bulk` | Bulk-create up to 50 shortened URLs |
| `GET` | `/api/urls` | List all links with cache telemetry |
| `PATCH` | `/api/urls/:slug` | Update destination, title, expiration, or active status |
| `DELETE` | `/api/urls/:slug` | Delete a short link and invalidate cache |
| `GET` | `/:slug` | Redirect to destination (cache-first) and record click telemetry |
| `GET` | `/api/urls/:slug/analytics` | Fetch per-link click analytics |
| `GET` | `/api/analytics/workspace` | Fetch workspace-wide aggregated analytics |
| `GET` | `/api/urls/:slug/trace` | Inspect redirect health and latency |

## Running Tests

```bash
cd server && npm test
```
