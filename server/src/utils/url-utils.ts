import crypto from "crypto";

const SLUG_ALPHABET =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const RESERVED_SLUGS = new Set(["api", "health", "examples", "api-docs", "metrics"]);
const CUSTOM_SLUG_REGEX = /^[a-zA-Z0-9_-]{3,32}$/;
const MAX_URL_LENGTH = 2048;

export interface UtmParams {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmTerm?: string;
  utmContent?: string;
}

export function generateSlug(length = 8): string {
  const bytes = crypto.randomBytes(length);
  let result = "";
  for (let i = 0; i < length; i++) {
    result += SLUG_ALPHABET[bytes[i] % SLUG_ALPHABET.length];
  }
  return result;
}

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }

  // Block RFC1918, loopback, and link-local IPv4 ranges
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }
  return false;
}

export function validateUrl(rawUrl: string, selfBaseUrl?: string): URL | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    if (isPrivateOrBlockedHost(parsed.hostname)) {
      return null;
    }
    if (selfBaseUrl) {
      const selfHost = new URL(selfBaseUrl).host.toLowerCase();
      if (parsed.host.toLowerCase() === selfHost) {
        return null;
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

export function validateCustomSlug(slug: string): string | null {
  const trimmed = slug.trim();
  if (!CUSTOM_SLUG_REGEX.test(trimmed)) {
    return "Custom slug must be 3-32 characters and contain only letters, numbers, hyphens, or underscores.";
  }
  if (RESERVED_SLUGS.has(trimmed.toLowerCase())) {
    return `"${trimmed}" is a reserved path and cannot be used as a slug.`;
  }
  return null;
}

export function buildDestinationUrl(rawUrl: string, utm: UtmParams): string {
  const url = new URL(rawUrl.trim());
  const map: Array<[string, string | undefined]> = [
    ["utm_source", utm.utmSource],
    ["utm_medium", utm.utmMedium],
    ["utm_campaign", utm.utmCampaign],
    ["utm_term", utm.utmTerm],
    ["utm_content", utm.utmContent],
  ];

  for (const [key, val] of map) {
    if (val && val.trim().length > 0) {
      url.searchParams.set(key, val.trim());
    }
  }
  return url.toString();
}

export function parseDeviceAndBrowser(userAgent = ""): {
  deviceType: string;
  browser: string;
} {
  const ua = userAgent.toLowerCase();
  let deviceType = "Desktop";
  if (/bot|crawl|spider|slurp|curl|wget/i.test(ua)) deviceType = "Bot";
  else if (/ipad|tablet/i.test(ua)) deviceType = "Tablet";
  else if (/mobile|iphone|android/i.test(ua)) deviceType = "Mobile";

  let browser = "Other";
  if (ua.includes("edg/")) browser = "Edge";
  else if (ua.includes("chrome/") && !ua.includes("edg/")) browser = "Chrome";
  else if (ua.includes("firefox/")) browser = "Firefox";
  else if (ua.includes("safari/") && !ua.includes("chrome/")) browser = "Safari";
  else if (ua.includes("curl/")) browser = "cURL";

  return { deviceType, browser };
}

export function parseReferrerHost(rawReferrer?: string): string {
  if (!rawReferrer) return "Direct";
  try {
    return new URL(rawReferrer).hostname || "Direct";
  } catch {
    return "Direct";
  }
}

export function hashVisitorIp(ip: string): string {
  return crypto
    .createHash("sha256")
    .update(`${ip}:${process.env.IP_HASH_SALT || "shortlink-salt"}`)
    .digest("hex");
}
