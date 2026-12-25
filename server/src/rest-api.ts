import dotenv from "dotenv";
import express from "express";
import cors from "cors";
import { db } from "./db/knex";
import { urlCache } from "./services/cache";
import { createUrlRateLimiter } from "./middleware/rate-limiter";
import {
  buildDestinationUrl,
  generateSlug,
  validateCustomSlug,
  validateUrl,
} from "./utils/url-utils";

dotenv.config();

export const app = express();
app.use(cors());
app.use(express.json());

const BASE_URL = process.env.SHORT_BASE_URL || "http://localhost:8000";

function formatUrlRecord(row: any) {
  const isExpired =
    row.expires_at !== null && new Date(row.expires_at).getTime() <= Date.now();
  return {
    id: row.id,
    slug: row.slug,
    shortUrl: `${BASE_URL}/${row.slug}`,
    originalUrl: row.original_url,
    destinationUrl: row.destination_url,
    utm: {
      utmSource: row.utm_source,
      utmMedium: row.utm_medium,
      utmCampaign: row.utm_campaign,
      utmTerm: row.utm_term,
      utmContent: row.utm_content,
    },
    expiresAt: row.expires_at,
    isExpired,
    clicks: row.clicks,
    lastClickedAt: row.last_clicked_at,
    createdAt: row.created_at,
  };
}

app.get("/", (_req, res) => {
  res.json({ service: "url-shortener", status: "ok" });
});

app.get("/health", (_req, res) => {
  res.json({ status: "ok", cache: urlCache.getStats() });
});

app.post("/api/urls", createUrlRateLimiter, async (req, res) => {
  try {
    const {
      url,
      customSlug,
      expiresAt,
      utmSource,
      utmMedium,
      utmCampaign,
      utmTerm,
      utmContent,
    } = req.body ?? {};

    if (!url || typeof url !== "string" || !validateUrl(url)) {
      return res.status(400).json({
        error: "Please provide a valid URL starting with http:// or https://.",
      });
    }

    let parsedExpiresAt: Date | null = null;
    if (expiresAt) {
      parsedExpiresAt = new Date(expiresAt);
      if (Number.isNaN(parsedExpiresAt.getTime())) {
        return res.status(400).json({ error: "Invalid expiration date format." });
      }
      if (parsedExpiresAt.getTime() <= Date.now()) {
        return res
          .status(400)
          .json({ error: "Expiration date must be in the future." });
      }
    }

    let slug = "";
    if (customSlug && typeof customSlug === "string" && customSlug.trim()) {
      const slugError = validateCustomSlug(customSlug);
      if (slugError) {
        return res.status(400).json({ error: slugError });
      }
      slug = customSlug.trim();
      const existing = await db("short_urls").where({ slug }).first();
      if (existing) {
        return res
          .status(409)
          .json({ error: `The custom slug "${slug}" is already taken.` });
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
        return res
          .status(500)
          .json({ error: "Failed to generate a unique slug. Please retry." });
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
        original_url: url.trim(),
        destination_url: destinationUrl,
        utm_source: utmSource?.trim() || null,
        utm_medium: utmMedium?.trim() || null,
        utm_campaign: utmCampaign?.trim() || null,
        utm_term: utmTerm?.trim() || null,
        utm_content: utmContent?.trim() || null,
        expires_at: parsedExpiresAt ? parsedExpiresAt.toISOString() : null,
      })
      .returning("*");

    urlCache.set(created.slug, {
      slug: created.slug,
      destinationUrl: created.destination_url,
      expiresAt: created.expires_at,
    });

    return res.status(201).json({ data: formatUrlRecord(created) });
  } catch (err: any) {
    if (err?.code === "23505") {
      return res.status(409).json({ error: "That custom slug is already taken." });
    }
    console.error("POST /api/urls error:", err);
    return res.status(500).json({ error: "Internal server error." });
  }
});

app.get("/api/urls", async (_req, res) => {
  try {
    const rows = await db("short_urls").select("*").orderBy("created_at", "desc");
    return res.json({
      data: rows.map(formatUrlRecord),
      cache: urlCache.getStats(),
    });
  } catch (err) {
    console.error("GET /api/urls error:", err);
    return res.status(500).json({ error: "Internal server error." });
  }
});

app.get("/api/urls/:slug", async (req, res) => {
  try {
    const row = await db("short_urls").where({ slug: req.params.slug }).first();
    if (!row) {
      return res.status(404).json({ error: "Short URL not found." });
    }
    return res.json({ data: formatUrlRecord(row) });
  } catch (err) {
    console.error("GET /api/urls/:slug error:", err);
    return res.status(500).json({ error: "Internal server error." });
  }
});

app.delete("/api/urls/:slug", async (req, res) => {
  try {
    const deleted = await db("short_urls")
      .where({ slug: req.params.slug })
      .del();
    if (!deleted) {
      return res.status(404).json({ error: "Short URL not found." });
    }
    urlCache.delete(req.params.slug);
    return res.status(204).send();
  } catch (err) {
    console.error("DELETE /api/urls/:slug error:", err);
    return res.status(500).json({ error: "Internal server error." });
  }
});

app.get("/:slug", async (req, res) => {
  const { slug } = req.params;

  const trackClickAsync = () => {
    db("short_urls")
      .where({ slug })
      .increment("clicks", 1)
      .update({ last_clicked_at: db.fn.now() })
      .catch((err) => console.error("Async click tracking failed:", err));
  };

  try {
    const cached = urlCache.get(slug);
    if (cached) {
      res.setHeader("X-Cache", "HIT");
      trackClickAsync();
      return res.redirect(302, cached.destinationUrl);
    }

    const row = await db("short_urls").where({ slug }).first();
    if (!row) {
      return res.status(404).json({ error: "Short URL not found." });
    }

    if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
      urlCache.delete(slug);
      return res.status(410).json({ error: "This short link has expired." });
    }

    urlCache.set(row.slug, {
      slug: row.slug,
      destinationUrl: row.destination_url,
      expiresAt: row.expires_at,
    });

    res.setHeader("X-Cache", "MISS");
    trackClickAsync();
    return res.redirect(302, row.destination_url);
  } catch (err) {
    console.error("GET /:slug error:", err);
    return res.status(500).json({ error: "Internal server error." });
  }
});

const PORT = process.env.PORT || 8000;
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`server has started on port ${PORT}`);
  });
}
