export interface UtmParams {
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmTerm?: string | null;
  utmContent?: string | null;
}

export interface ShortUrlRecord {
  id: string;
  slug: string;
  shortUrl: string;
  originalUrl: string;
  destinationUrl: string;
  utm: UtmParams;
  expiresAt: string | null;
  isExpired: boolean;
  clicks: number;
  lastClickedAt: string | null;
  createdAt: string;
}

export interface CacheStats {
  size: number;
  maxSize: number;
  hits: number;
  misses: number;
  hitRate: number;
}

export interface CreateUrlPayload {
  url: string;
  customSlug?: string;
  expiresAt?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmTerm?: string;
  utmContent?: string;
}

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:8000";

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      // ignore non-JSON error bodies
    }
    throw new Error(message);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export async function fetchUrls(): Promise<{
  data: ShortUrlRecord[];
  cache: CacheStats;
}> {
  const res = await fetch(`${API_BASE}/api/urls`);
  return handleResponse(res);
}

export async function createShortUrl(
  payload: CreateUrlPayload
): Promise<{ data: ShortUrlRecord }> {
  const res = await fetch(`${API_BASE}/api/urls`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function deleteShortUrl(slug: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/urls/${encodeURIComponent(slug)}`, {
    method: "DELETE",
  });
  return handleResponse(res);
}
