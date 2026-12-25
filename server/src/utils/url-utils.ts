import crypto from "crypto";

const SLUG_ALPHABET =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const RESERVED_SLUGS = new Set(["api", "health", "examples", "api-docs"]);
const CUSTOM_SLUG_REGEX = /^[a-zA-Z0-9_-]{3,32}$/;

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

export function validateUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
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
