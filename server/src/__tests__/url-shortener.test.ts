import { describe, it, expect } from "vitest";
import { LruUrlCache } from "../services/cache";
import {
  buildDestinationUrl,
  generateSlug,
  validateCustomSlug,
  validateUrl,
} from "../utils/url-utils";

describe("URL & Slug Utilities", () => {
  it("generates an 8-character URL-safe slug by default", () => {
    const slug = generateSlug();
    expect(slug).toMatch(/^[a-zA-Z0-9]{8}$/);
  });

  it("accepts valid http/https URLs and rejects unsafe schemes", () => {
    expect(validateUrl("https://rewardflightfinder.com/search")).not.toBeNull();
    expect(validateUrl("http://example.com")).not.toBeNull();
    expect(validateUrl("javascript:alert(1)")).toBeNull();
    expect(validateUrl("not-a-url")).toBeNull();
  });

  it("validates custom slugs and blocks reserved paths", () => {
    expect(validateCustomSlug("summer-2026")).toBeNull();
    expect(validateCustomSlug("ab")).not.toBeNull();
    expect(validateCustomSlug("api")).not.toBeNull();
    expect(validateCustomSlug("bad slug!")).not.toBeNull();
  });

  it("merges UTM parameters without clobbering existing query params", () => {
    const result = buildDestinationUrl("https://example.com/deals?ref=home", {
      utmSource: "newsletter",
      utmMedium: "email",
      utmCampaign: "winter_launch",
    });
    const parsed = new URL(result);
    expect(parsed.searchParams.get("ref")).toBe("home");
    expect(parsed.searchParams.get("utm_source")).toBe("newsletter");
    expect(parsed.searchParams.get("utm_medium")).toBe("email");
    expect(parsed.searchParams.get("utm_campaign")).toBe("winter_launch");
  });
});

describe("LruUrlCache", () => {
  it("tracks cache hits, misses, and evicts least-recently-used entries", () => {
    const cache = new LruUrlCache(2, 60_000);
    cache.set("a", { slug: "a", destinationUrl: "https://a.com", expiresAt: null });
    cache.set("b", { slug: "b", destinationUrl: "https://b.com", expiresAt: null });

    // Touch "a" so "b" becomes least recently used
    expect(cache.get("a")?.destinationUrl).toBe("https://a.com");

    // Adding "c" should evict "b"
    cache.set("c", { slug: "c", destinationUrl: "https://c.com", expiresAt: null });
    expect(cache.get("b")).toBeNull();
    expect(cache.get("a")?.destinationUrl).toBe("https://a.com");
    expect(cache.get("c")?.destinationUrl).toBe("https://c.com");

    const stats = cache.getStats();
    expect(stats.hits).toBe(3);
    expect(stats.misses).toBe(1);
    expect(stats.hitRate).toBe(75);
  });

  it("does not cache or return expired links", () => {
    const cache = new LruUrlCache(10, 60_000);
    const pastIso = new Date(Date.now() - 10_000).toISOString();
    cache.set("old", {
      slug: "old",
      destinationUrl: "https://expired.com",
      expiresAt: pastIso,
    });
    expect(cache.get("old")).toBeNull();
  });
});
