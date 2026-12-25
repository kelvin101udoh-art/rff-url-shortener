import { describe, it, expect } from "vitest";
import { LruUrlCache } from "../services/cache";
import {
  buildDestinationUrl,
  generateSlug,
  hashVisitorIp,
  parseDeviceAndBrowser,
  parseReferrerHost,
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

  it("blocks SSRF private/loopback hosts, credentials, and redirect self-loops", () => {
    expect(validateUrl("http://localhost:8000/admin")).toBeNull();
    expect(validateUrl("http://127.0.0.1/secret")).toBeNull();
    expect(validateUrl("http://192.168.1.10/router")).toBeNull();
    expect(validateUrl("http://169.254.169.254/latest/meta-data/")).toBeNull();
    expect(validateUrl("https://user:pass@example.com")).toBeNull();
    expect(validateUrl("http://localhost:8000/abc", "http://localhost:8000")).toBeNull();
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

  it("parses device, browser, referrer, and deterministic IP hashes", () => {
    expect(
      parseDeviceAndBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1")
    ).toEqual({ deviceType: "Mobile", browser: "Safari" });
    expect(parseReferrerHost("https://www.linkedin.com/feed")).toBe("www.linkedin.com");
    expect(parseReferrerHost()).toBe("Direct");
    expect(hashVisitorIp("203.0.113.10")).toBe(hashVisitorIp("203.0.113.10"));
    expect(hashVisitorIp("203.0.113.10")).not.toBe(hashVisitorIp("203.0.113.11"));
  });
});

describe("LruUrlCache", () => {
  it("tracks cache hits, misses, and evicts least-recently-used entries", () => {
    const cache = new LruUrlCache(2, 60_000);
    cache.set("a", { slug: "a", destinationUrl: "https://a.com", expiresAt: null });
    cache.set("b", { slug: "b", destinationUrl: "https://b.com", expiresAt: null });

    expect(cache.get("a")?.destinationUrl).toBe("https://a.com");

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
