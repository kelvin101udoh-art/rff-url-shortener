import { dispatchWebhook } from "./services/webhook";
import crypto from "crypto";
import dotenv from "dotenv";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { db } from "./db/knex";
import { urlCache } from "./services/cache";
import { createUrlRateLimiter } from "./middleware/rate-limiter";
import {
  buildDestinationUrl,
  generateSlug,
  hashVisitorIp,
  parseDeviceAndBrowser,
  parseReferrerHost,
  validateCustomSlug,
  validateUrl,
} from "./utils/url-utils";

dotenv.config();

export const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(cors());
app.use(express.json({ limit: "16kb" }));

app.use((req, res, next) => {
  const reqId = (req.headers["x-request-id"] as string) || crypto.randomUUID();
  res.setHeader("X-Request-Id", reqId);
  next();
});

const BASE_URL = process.env.SHORT_BASE_URL || "http://localhost:8000";

function formatUrlRecord(row: any) {
  const isTimeExpired =
    row.expires_at !== null && new Date(row.expires_at).getTime() <= Date.now();
  const isClickLimitReached =
    row.max_clicks !== null && row.max_clicks !== undefined && row.clicks >= row.max_clicks;

  return {
    id: row.id,
    slug: row.slug,
    title: row.title ?? null,
    isActive: row.is_active ?? true,
    shortUrl: `${BASE_URL}/${row.slug}`,
    originalUrl: row.original_url,
    destinationUrl: row.destination_url,
    abOriginalUrl: row.ab_original_url ?? null,
    abDestinationUrl: row.ab_destination_url ?? null,
    abSplitPercent: row.ab_split_percent ?? 50,
    maxClicks: row.max_clicks ?? null,
    webhookUrl: row.webhook_url ?? null,
    isClickLimitReached,
    utm: {
      utmSource: row.utm_source,
      utmMedium: row.utm_medium,
      utmCampaign: row.utm_campaign,
      utmTerm: row.utm_term,
      utmContent: row.utm_content,
    },
    expiresAt: row.expires_at,
    isExpired: isTimeExpired || isClickLimitReached,
    clicks: row.clicks,
    lastClickedAt: row.last_clicked_at,
    createdAt: row.createdAt,
  };
}

function cacheRecord(row: any) {
  urlCache.set(row.slug, {
    slug: row.slug,
    destinationUrl: row.destination_url,
    abDestinationUrl: row.ab_destination_url ?? null,
    abSplitPercent: row.ab_split_percent ?? 50,
    expiresAt: row.expires_at,
    maxClicks: row.max_clicks ?? null,
    webhookUrl: row.webhook_url ?? null,
    clicks: row.clicks ?? 0,
  });
}

app.get("/", (_req, res) => {
  res.json({ service: "url-shortener", version: "2.1.0", status: "ok" });
});

app.get("/health", async (_req, res) => {
  try {
    await db.raw("SELECT 1");
    res.json({ status: "ok", db: "connected", cache: urlCache.getStats() });
  } catch {
    res.status(503).json({ status: "degraded", db: "disconnected" });
  }
});

// Create Short URL (supports A/B Split Testing + Max-Clicks Cap)
function normalizeInputUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(trimmed)) return `https://${trimmed}`;
  return trimmed;
}
app.post("/api/urls", createUrlRateLimiter, async (req, res) => {
  try {
    const {
      url,
      abUrl,
      abSplitPercent,
      maxClicks,
      webhookUrl,
      webhookSecret,
      title,
      customSlug,
      expiresAt,
      utmSource,
      utmMedium,
      utmCampaign,
      utmTerm,
      utmContent,
    } = req.body ?? {};

    if (!url || typeof url !== "string" || !validateUrl(url, BASE_URL)) {
      res.status(400).json({
        error:
          "Please provide a valid public http:// or https:// URL (private IPs and self-loops are blocked).",
      });
      return;
    }

    let parsedAbOriginal: string | null = null;
    let parsedAbDest: string | null = null;
    let splitPct = 50;

    if (abUrl && typeof abUrl === "string" && abUrl.trim()) {
      if (!validateUrl(abUrl, BASE_URL)) {
        res.status(400).json({ error: "Variant B URL must be a valid public http:// or https:// URL." });
        return;
      }
      parsedAbOriginal = abUrl.trim();
      parsedAbDest = buildDestinationUrl(parsedAbOriginal, {
        utmSource,
        utmMedium,
        utmCampaign,
        utmTerm,
        utmContent,
      });
      const candidatePct = Number(abSplitPercent);
      if (!Number.isNaN(candidatePct) && candidatePct >= 1 && candidatePct <= 99) {
        splitPct = Math.round(candidatePct);
      }
    }

    let parsedMaxClicks: number | null = null;
    if (maxClicks !== undefined && maxClicks !== null && maxClicks !== "") {
      const n = Number(maxClicks);
      if (!Number.isInteger(n) || n < 1 || n > 10_000_000) {
        res.status(400).json({ error: "Max clicks must be a positive integer." });
        return;
      }
      parsedMaxClicks = n;
    }

    let parsedExpiresAt: Date | null = null;
    if (expiresAt) {
      parsedExpiresAt = new Date(expiresAt);
      if (Number.isNaN(parsedExpiresAt.getTime())) {
        res.status(400).json({ error: "Invalid expiration date format." });
        return;
      }
      if (parsedExpiresAt.getTime() <= Date.now()) {
        res.status(400).json({ error: "Expiration date must be in the future." });
        return;
      }
    }

    let slug = "";
    if (customSlug && typeof customSlug === "string" && customSlug.trim()) {
      const slugError = validateCustomSlug(customSlug);
      if (slugError) {
        res.status(400).json({ error: slugError });
        return;
      }
      slug = customSlug.trim();
      const existing = await db("short_urls").where({ slug }).first();
      if (existing) {
        res.status(409).json({ error: `The custom slug "${slug}" is already taken.` });
        return;
      }
    } else {
      for (let attempt = 0; attempt < 5; attempt++) {
        const candidate = generateSlug(8);
        const existing = await db("short_urls").where({ slug: candidate }).first();
        if (!existing) {
          slug = candidate;
          break;
        }
      }
      if (!slug) {
        res.status(500).json({ error: "Failed to generate a unique slug. Please retry." });
        return;
      }
    }

    const destinationUrl = buildDestinationUrl(url, {
      utmSource,
      utmMedium,
      utmCampaign,
      utmTerm,
      utmContent,
    });

    const [created] = await db("short_urls")
      .insert({
        slug,
        title: typeof title === "string" && title.trim() ? title.trim().slice(0, 120) : null,
        is_active: true,
        original_url: url.trim(),
        destination_url: destinationUrl,
        ab_original_url: parsedAbOriginal,
        ab_destination_url: parsedAbDest,
        ab_split_percent: splitPct,
        max_clicks: parsedMaxClicks,
        webhook_url: typeof webhookUrl === 'string' && /^https?:\/\//i.test(webhookUrl.trim()) ? webhookUrl.trim() : null,
        webhook_secret: typeof webhookSecret === 'string' && webhookSecret.trim() ? webhookSecret.trim() : null,
        utm_source: utmSource?.trim() || null,
        utm_medium: utmMedium?.trim() || null,
        utm_campaign: utmCampaign?.trim() || null,
        utm_term: utmTerm?.trim() || null,
        utm_content: utmContent?.trim() || null,
        expires_at: parsedExpiresAt ? parsedExpiresAt.toISOString() : null,
      })
      .returning("*");

    cacheRecord(created);
    res.status(201).json({ data: formatUrlRecord(created) });
  } catch (err: any) {
    if (err?.code === "23505") {
      res.status(409).json({ error: "That custom slug is already taken." });
      return;
    }
    console.error("POST /api/urls error:", err);
    res.status(500).json({ error: "Internal server error." });
  }
});

// Bulk URL Shortening (up to 50 URLs)
app.post("/api/urls/bulk", createUrlRateLimiter, async (req, res) => {
  try {
    const items = req.body?.urls;
    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: "Provide a non-empty 'urls' array." });
      return;
    }
    if (items.length > 20) {
      res.status(400).json({ error: "Bulk shortening supports up to 50 URLs per request." });
      return;
    }

    const createdLinks: any[] = [];
    const errors: Array<{ index: number; error: string }> = [];

    for (let i = 0; i < items.length; i++) {
      const entry = typeof items[i] === "string" ? { url: items[i] } : items[i] ?? {};
      const rawUrl = entry.url;

      if (!rawUrl || typeof rawUrl !== "string" || !validateUrl(rawUrl, BASE_URL)) {
        errors.push({ index: i, error: "Invalid or blocked URL." });
        continue;
      }

      let slug = "";
      if (entry.customSlug && typeof entry.customSlug === "string" && entry.customSlug.trim()) {
        const slugError = validateCustomSlug(entry.customSlug);
        if (slugError) {
          errors.push({ index: i, error: slugError });
          continue;
        }
        slug = entry.customSlug.trim();
        const existing = await db("short_urls").where({ slug }).first();
        if (existing) {
          errors.push({ index: i, error: `Slug "${slug}" is already taken.` });
          continue;
        }
      } else {
        for (let attempt = 0; attempt < 5; attempt++) {
          const candidate = generateSlug(8);
          const existing = await db("short_urls").where({ slug: candidate }).first();
          if (!existing) {
            slug = candidate;
            break;
          }
        }
      }

      if (!slug) {
        errors.push({ index: i, error: "Could not allocate unique slug." });
        continue;
      }

      const destinationUrl = buildDestinationUrl(rawUrl, {
        utmSource: entry.utmSource,
        utmMedium: entry.utmMedium,
        utmCampaign: entry.utmCampaign,
        utmTerm: entry.utmTerm,
        utmContent: entry.utmContent,
      });

      const [created] = await db("short_urls")
        .insert({
          slug,
          title: typeof entry.title === "string" && entry.title.trim() ? entry.title.trim().slice(0, 120) : null,
          is_active: true,
          original_url: rawUrl.trim(),
          destination_url: destinationUrl,
          utm_source: entry.utmSource?.trim() || null,
          utm_medium: entry.utmMedium?.trim() || null,
          utm_campaign: entry.utmCampaign?.trim() || null,
          utm_term: entry.utmTerm?.trim() || null,
          utm_content: entry.utmContent?.trim() || null,
          expires_at: null,
        })
        .returning("*");

      cacheRecord(created);
      createdLinks.push(formatUrlRecord(created));
    }

    res.status(201).json({
      data: createdLinks,
      errors,
      summary: { requested: items.length, created: createdLinks.length, failed: errors.length },
    });
  } catch (err) {
    console.error("POST /api/urls/bulk error:", err);
    res.status(500).json({ error: "Internal server error." });
  }
});

// List Short URLs
app.get("/api/urls", async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const status = typeof req.query.status === "string" ? req.query.status : "all";

    const query = db("short_urls");
    if (search) {
      query.where((qb) => {
        qb.whereILike("slug", `%${search}%`)
          .orWhereILike("original_url", `%${search}%`)
          .orWhereILike("title", `%${search}%`)
          .orWhereILike("utm_campaign", `%${search}%`);
      });
    }
    if (status === "paused") {
      query.andWhere("is_active", false);
    } else if (status === "expired") {
      query.where((qb) => {
        qb.where((sub) => sub.whereNotNull("expires_at").andWhere("expires_at", "<=", db.fn.now()))
          .orWhere((sub) => sub.whereNotNull("max_clicks").andWhereRaw("clicks >= max_clicks"));
      });
    } else if (status === "active") {
      query
        .andWhere("is_active", true)
        .andWhere((qb) => qb.whereNull("expires_at").orWhere("expires_at", ">", db.fn.now()))
        .andWhere((qb) => qb.whereNull("max_clicks").orWhereRaw("clicks < max_clicks"));
    }

    const [{ count }] = await query.clone().count("* as count");
    const rows = await query
      .select("*")
      .orderBy("createdAt", "desc")
      .limit(limit)
      .offset((page - 1) * limit);

    res.json({
      data: rows.map(formatUrlRecord),
      pagination: {
        page,
        limit,
        total: Number(count),
        totalPages: Math.max(1, Math.ceil(Number(count) / limit)),
      },
      cache: urlCache.getStats(),
    });
  } catch (err) {
    console.error("GET /api/urls error:", err);
    res.status(500).json({ error: "Internal server error." });
  }
});

// Get Single Short URL
app.get("/api/urls/:slug", async (req, res) => {
  try {
    const row = await db("short_urls").where({ slug: req.params.slug }).first();
    if (!row) {
      res.status(404).json({ error: "Short URL not found." });
      return;
    }
    res.json({ data: formatUrlRecord(row) });
  } catch (err) {
    console.error("GET /api/urls/:slug error:", err);
    res.status(500).json({ error: "Internal server error." });
  }
});

// Dynamic Link Update (PATCH) with LRU Cache Invalidation
app.patch("/api/urls/:slug", async (req, res) => {
  try {
    const existing = await db("short_urls").where({ slug: req.params.slug }).first();
    if (!existing) {
      res.status(404).json({ error: "Short URL not found." });
      return;
    }

    const {
      url,
      abUrl,
      abSplitPercent,
      maxClicks,
      webhookUrl,
      webhookSecret,
      title,
      isActive,
      expiresAt,
      utmSource,
      utmMedium,
      utmCampaign,
      utmTerm,
      utmContent,
    } = req.body ?? {};

    const nextOriginalUrl = url !== undefined ? String(url).trim() : existing.original_url;
    if (url !== undefined && !validateUrl(nextOriginalUrl, BASE_URL)) {
      res.status(400).json({ error: "Please provide a valid public http:// or https:// URL." });
      return;
    }

    let nextExpiresAt = existing.expires_at;
    if (expiresAt === null || expiresAt === "") {
      nextExpiresAt = null;
    } else if (expiresAt !== undefined) {
      const parsed = new Date(expiresAt);
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
        res.status(400).json({ error: "Expiration date must be a valid future date." });
        return;
      }
      nextExpiresAt = parsed.toISOString();
    }

    let nextMaxClicks = existing.max_clicks;
    if (maxClicks === null || maxClicks === "") {
      nextMaxClicks = null;
    } else if (maxClicks !== undefined) {
      const n = Number(maxClicks);
      if (!Number.isInteger(n) || n < 1) {
        res.status(400).json({ error: "Max clicks must be a positive integer." });
        return;
      }
      nextMaxClicks = n;
    }

    const nextUtm = {
      utmSource: utmSource !== undefined ? utmSource?.trim() || null : existing.utm_source,
      utmMedium: utmMedium !== undefined ? utmMedium?.trim() || null : existing.utm_medium,
      utmCampaign: utmCampaign !== undefined ? utmCampaign?.trim() || null : existing.utm_campaign,
      utmTerm: utmTerm !== undefined ? utmTerm?.trim() || null : existing.utm_term,
      utmContent: utmContent !== undefined ? utmContent?.trim() || null : existing.utm_content,
    };

    const nextDestinationUrl = buildDestinationUrl(nextOriginalUrl, {
      utmSource: nextUtm.utmSource ?? undefined,
      utmMedium: nextUtm.utmMedium ?? undefined,
      utmCampaign: nextUtm.utmCampaign ?? undefined,
      utmTerm: nextUtm.utmTerm ?? undefined,
      utmContent: nextUtm.utmContent ?? undefined,
    });

    let nextAbOriginal = existing.ab_original_url;
    let nextAbDest = existing.ab_destination_url;
    if (abUrl === null || abUrl === "") {
      nextAbOriginal = null;
      nextAbDest = null;
    } else if (abUrl !== undefined) {
      if (!validateUrl(String(abUrl), BASE_URL)) {
        res.status(400).json({ error: "Variant B URL must be a valid public URL." });
        return;
      }
      nextAbOriginal = String(abUrl).trim();
      nextAbDest = buildDestinationUrl(nextAbOriginal, {
        utmSource: nextUtm.utmSource ?? undefined,
        utmMedium: nextUtm.utmMedium ?? undefined,
        utmCampaign: nextUtm.utmCampaign ?? undefined,
        utmTerm: nextUtm.utmTerm ?? undefined,
        utmContent: nextUtm.utmContent ?? undefined,
      });
    }

    const nextSplit =
      abSplitPercent !== undefined && Number(abSplitPercent) >= 1 && Number(abSplitPercent) <= 99
        ? Math.round(Number(abSplitPercent))
        : existing.ab_split_percent;

    const nextIsActive = typeof isActive === "boolean" ? isActive : existing.is_active;

    const [updated] = await db("short_urls")
      .where({ slug: req.params.slug })
      .update({
        title: title !== undefined ? (title?.trim()?.slice(0, 120) || null) : existing.title,
        is_active: nextIsActive,
        original_url: nextOriginalUrl,
        destination_url: nextDestinationUrl,
        ab_original_url: nextAbOriginal,
        ab_destination_url: nextAbDest,
        ab_split_percent: nextSplit,
        max_clicks: nextMaxClicks,
        webhook_url: webhookUrl === null || webhookUrl === '' ? null : typeof webhookUrl === 'string' && /^https?:\/\//i.test(webhookUrl.trim()) ? webhookUrl.trim() : existing.webhook_url,
        webhook_secret: webhookSecret === null || webhookSecret === '' ? null : typeof webhookSecret === 'string' && webhookSecret.trim() ? webhookSecret.trim() : existing.webhook_secret,
        utm_source: nextUtm.utmSource,
        utm_medium: nextUtm.utmMedium,
        utm_campaign: nextUtm.utmCampaign,
        utm_term: nextUtm.utmTerm,
        utm_content: nextUtm.utmContent,
        expires_at: nextExpiresAt,
      })
      .returning("*");

    urlCache.delete(updated.slug);
    if (updated.is_active) {
      cacheRecord(updated);
    }

    res.json({ data: formatUrlRecord(updated) });
  } catch (err) {
    console.error("PATCH /api/urls/:slug error:", err);
    res.status(500).json({ error: "Internal server error." });
  }
});

// Global Workspace Analytics Overview (SQL Aggregations across all links)
app.get("/api/analytics/overview", async (_req, res) => {
  try {
    const [totals, uniqueRow, byDevice, byBrowser, byReferrer, dailyTimeline, topLinks] =
      await Promise.all([
        db("short_urls").count("* as totalLinks").sum("clicks as totalClicks").first(),
        db("click_events").countDistinct("ip_hash as uniqueVisitors").first(),
        db("click_events")
          .select("device_type as label")
          .count("* as count")
          .groupBy("device_type")
          .orderBy("count", "desc"),
        db("click_events")
          .select("browser as label")
          .count("* as count")
          .groupBy("browser")
          .orderBy("count", "desc"),
        db("click_events")
          .select("referrer as label")
          .count("* as count")
          .groupBy("referrer")
          .orderBy("count", "desc")
          .limit(10),
        db("click_events")
          .where("clicked_at", ">=", db.raw("NOW() - INTERVAL '7 days'"))
          .select(db.raw("TO_CHAR(DATE_TRUNC('day', clicked_at), 'YYYY-MM-DD') as date"))
          .count("* as count")
          .groupByRaw("DATE_TRUNC('day', clicked_at)")
          .orderByRaw("DATE_TRUNC('day', clicked_at) ASC"),
        db("short_urls").orderBy("clicks", "desc").limit(10),
      ]);

    res.json({
      data: {
        totalLinks: Number(totals?.totalLinks || 0),
        totalClicks: Number(totals?.totalClicks || 0),
        uniqueVisitors: Number(uniqueRow?.uniqueVisitors || 0),
        devices: byDevice.map((r: any) => ({ label: r.label, count: Number(r.count) })),
        browsers: byBrowser.map((r: any) => ({ label: r.label, count: Number(r.count) })),
        referrers: byReferrer.map((r: any) => ({ label: r.label, count: Number(r.count) })),
        dailyClicks: dailyTimeline.map((r: any) => ({ date: r.date, count: Number(r.count) })),
        topLinks: topLinks.map(formatUrlRecord),
        cache: urlCache.getStats(),
      },
    });
  } catch (err) {
    console.error("GET /api/analytics/overview error:", err);
    res.status(500).json({ error: "Failed to load workspace analytics." });
  }
});
// Rich Per-Link Analytics Endpoint (includes A/B Variant Split)
app.get("/api/urls/:slug/analytics", async (req, res) => {
  try {
    const link = await db("short_urls").where({ slug: req.params.slug }).first();
    if (!link) {
      res.status(404).json({ error: "Short URL not found." });
      return;
    }

    const [uniqueRow, byDevice, byBrowser, byReferrer, byVariant, dailyTimeline] =
      await Promise.all([
        db("click_events")
          .where({ short_url_id: link.id })
          .countDistinct("ip_hash as uniqueVisitors")
          .first(),
        db("click_events")
          .where({ short_url_id: link.id })
          .select("device_type as label")
          .count("* as count")
          .groupBy("device_type")
          .orderBy("count", "desc"),
        db("click_events")
          .where({ short_url_id: link.id })
          .select("browser as label")
          .count("* as count")
          .groupBy("browser")
          .orderBy("count", "desc"),
        db("click_events")
          .where({ short_url_id: link.id })
          .select("referrer as label")
          .count("* as count")
          .groupBy("referrer")
          .orderBy("count", "desc")
          .limit(10),
        db("click_events")
          .where({ short_url_id: link.id })
          .select("variant as label")
          .count("* as count")
          .groupBy("variant")
          .orderBy("label", "asc"),
        db("click_events")
          .where({ short_url_id: link.id })
          .andWhere("clicked_at", ">=", db.raw("NOW() - INTERVAL '7 days'"))
          .select(db.raw("TO_CHAR(DATE_TRUNC('day', clicked_at), 'YYYY-MM-DD') as date"))
          .count("* as count")
          .groupByRaw("DATE_TRUNC('day', clicked_at)")
          .orderByRaw("DATE_TRUNC('day', clicked_at) ASC"),
      ]);

    res.json({
      data: {
        link: formatUrlRecord(link),
        totalClicks: link.clicks,
        uniqueVisitors: Number(uniqueRow?.uniqueVisitors || 0),
        devices: byDevice.map((r: any) => ({ label: r.label, count: Number(r.count) })),
        browsers: byBrowser.map((r: any) => ({ label: r.label, count: Number(r.count) })),
        referrers: byReferrer.map((r: any) => ({ label: r.label, count: Number(r.count) })),
        variants: byVariant.map((r: any) => ({ label: r.label, count: Number(r.count) })),
        dailyClicks: dailyTimeline.map((r: any) => ({ date: r.date, count: Number(r.count) })),
      },
    });
  } catch (err) {
    console.error("GET /api/urls/:slug/analytics error:", err);
    res.status(500).json({ error: "Internal server error." });
  }
});

// Live Redirect Trace & Destination Health Inspector (does not inflate click analytics)
app.get("/api/urls/:slug/trace", async (req, res) => {
  const { slug } = req.params;
  const startNs = process.hrtime.bigint();

  try {
    let cacheStatus: "HIT" | "MISS" = "MISS";
    let status: "active" | "paused" | "expired" | "cap_reached" = "active";
    let destA = "";
    let destB: string | null = null;
    let splitPct = 50;

    const cached = urlCache.get(slug);
    if (cached) {
      cacheStatus = "HIT";
      destA = cached.destinationUrl;
      destB = cached.abDestinationUrl ?? null;
      splitPct = cached.abSplitPercent ?? 50;
    } else {
      const row = await db("short_urls").where({ slug }).first();
      if (!row) {
        res.status(404).json({ error: "Short URL not found." });
        return;
      }
      destA = row.destination_url;
      destB = row.ab_destination_url ?? null;
      splitPct = row.ab_split_percent ?? 50;

      if (!row.is_active) {
        status = "paused";
      } else if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
        status = "expired";
      } else if (row.max_clicks !== null && row.clicks >= row.max_clicks) {
        status = "cap_reached";
      } else {
        cacheRecord(row);
      }
    }

    const lookupMs = Number((Number(process.hrtime.bigint() - startNs) / 1_000_000).toFixed(2));
    const isA = !destB || Math.random() * 100 < splitPct;
    const selectedVariant = isA ? "A" : "B";
    const resolvedDestination = isA ? destA : (destB as string);

    // Live non-destructive destination health probe (3s timeout)
    const probeStart = Date.now();
    let destinationHealth: { reachable: boolean; httpStatus: number | null; latencyMs: number } = {
      reachable: false,
      httpStatus: null,
      latencyMs: 0,
    };

    try {
      const probe = await fetch(resolvedDestination, {
        method: "HEAD",
        redirect: "follow",
        signal: AbortSignal.timeout(3000),
      });
      destinationHealth = {
        reachable: probe.status < 400,
        httpStatus: probe.status,
        latencyMs: Date.now() - probeStart,
      };
    } catch {
      destinationHealth = {
        reachable: false,
        httpStatus: null,
        latencyMs: Date.now() - probeStart,
      };
    }

    res.json({
      data: {
        slug,
        status,
        cacheStatus,
        lookupMs,
        abEnabled: Boolean(destB),
        selectedVariant,
        resolvedDestination,
        destinationHealth,
        requestId: res.getHeader("X-Request-Id"),
      },
    });
  } catch (err) {
    console.error("GET /api/urls/:slug/trace error:", err);
    res.status(500).json({ error: "Internal server error." });
  }
});

// Delete Short URL
// Fire a signed HMAC-SHA256 test webhook on demand
app.post("/api/urls/:slug/webhook-test", async (req, res) => {
  const { slug } = req.params;
  try {
    const row = await db("short_urls").where({ slug }).first();
    if (!row) {
      res.status(404).json({ error: "Short URL not found." });
      return;
    }
    if (!row.webhook_url) {
      res.status(400).json({ error: "No webhook URL configured for this link." });
      return;
    }
    const result = await dispatchWebhook(row.webhook_url, row.webhook_secret, "link.test", {
      slug: row.slug,
      destinationUrl: row.destination_url,
      clicks: row.clicks,
      maxClicks: row.max_clicks,
    });
    res.json({ data: result });
  } catch (err) {
    console.error("POST /api/urls/:slug/webhook-test error:", err);
    res.status(500).json({ error: "Failed to dispatch test webhook." });
  }
});
app.delete("/api/urls/:slug", async (req, res) => {
  try {
    const deleted = await db("short_urls").where({ slug: req.params.slug }).del();
    if (!deleted) {
      res.status(404).json({ error: "Short URL not found." });
      return;
    }
    urlCache.delete(req.params.slug);
    res.status(204).send();
  } catch (err) {
    console.error("DELETE /api/urls/:slug error:", err);
    res.status(500).json({ error: "Internal server error." });
  }
});

// High-Performance Cached Redirect + A/B Routing + Max-Clicks Enforcement + Async Analytics
app.get("/:slug", async (req, res) => {
  const { slug } = req.params;
  const referrer = parseReferrerHost(req.get("referer"));
  const { deviceType, browser } = parseDeviceAndBrowser(req.get("user-agent") || "");
  const ipHash = hashVisitorIp(req.ip || req.socket.remoteAddress || "unknown");

  const pickTarget = (destA: string, destB?: string | null, splitPct = 50) => {
    if (!destB) return { target: destA, variant: "A" as const };
    const isA = Math.random() * 100 < splitPct;
    return isA
      ? { target: destA, variant: "A" as const }
      : { target: destB, variant: "B" as const };
  };

  const trackClickAsync = (variant: "A" | "B") => {
    urlCache.incrementClick(slug);
    db("short_urls")
      .where({ slug })
      .increment("clicks", 1)
      .update({ last_clicked_at: db.fn.now() })
      .returning("id")
      .then((rows) => {
        const shortUrlId = rows?.[0]?.id;
        if (shortUrlId) {
          return db("click_events").insert({
            short_url_id: shortUrlId,
            referrer,
            device_type: deviceType,
            browser,
            ip_hash: ipHash,
            variant,
          });
        }
      })
      .catch((err) => console.error("Async click tracking failed:", err));
  };

  try {
    const cached = urlCache.get(slug);
    if (cached) {
      const { target, variant } = pickTarget(
        cached.destinationUrl,
        cached.abDestinationUrl,
        cached.abSplitPercent
      );
      res.setHeader("X-Cache", "HIT");
      res.setHeader("X-AB-Variant", variant);
      res.setHeader("Cache-Control", "no-store");
      trackClickAsync(variant);
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate"); res.redirect(302, target);
      return;
    }

    const row = await db("short_urls").where({ slug }).first();
    if (!row) {
      res.status(404).json({ error: "Short URL not found." });
      return;
    }

    if (!row.is_active) {
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate"); res.status(410).json({ error: "This short link has been paused." });
      return;
    }

    if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
      urlCache.delete(slug);
      res.status(410).json({ error: "This short link has expired." });
      return;
    }

    if (row.max_clicks !== null && row.clicks >= row.max_clicks) {
      urlCache.delete(slug);
      res.status(410).json({ error: "This short link has reached its maximum click limit." });
      return;
    }

    cacheRecord(row);
    const { target, variant } = pickTarget(
      row.destination_url,
      row.ab_destination_url,
      row.ab_split_percent
    );

    res.setHeader("X-Cache", "MISS");
    res.setHeader("X-AB-Variant", variant);
    res.setHeader("Cache-Control", "no-store");
    trackClickAsync(variant);
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate"); res.redirect(302, target);
  } catch (err) {
    console.error("GET /:slug error:", err);
    res.status(500).json({ error: "Internal server error." });
  }
});

const PORT = process.env.PORT || 8000;
if (require.main === module) {
  const server = app.listen(PORT, () => {
    console.log(`server has started on port ${PORT}`);
  });

  const shutdown = () => {
    server.close(() => {
      db.destroy().finally(() => process.exit(0));
    });
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}








