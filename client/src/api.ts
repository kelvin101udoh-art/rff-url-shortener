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
  title: string | null;
  isActive: boolean;
  shortUrl: string;
  originalUrl: string;
  destinationUrl: string;
  abOriginalUrl: string | null;
  abDestinationUrl: string | null;
  abSplitPercent: number;
  maxClicks: number | null;
  webhookUrl?: string | null;
  isClickLimitReached: boolean;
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

export interface AnalyticsBreakdown {
  label: string;
  count: number;
}

export interface LinkAnalytics {
  link: ShortUrlRecord;
  totalClicks: number;
  uniqueVisitors: number;
  devices: AnalyticsBreakdown[];
  browsers: AnalyticsBreakdown[];
  referrers: AnalyticsBreakdown[];
  variants: AnalyticsBreakdown[];
  dailyClicks: Array<{ date: string; count: number }>;
}

export interface TraceResult {
  slug: string;
  status: "active" | "paused" | "expired" | "cap_reached";
  cacheStatus: "HIT" | "MISS";
  lookupMs: number;
  abEnabled: boolean;
  selectedVariant: "A" | "B";
  resolvedDestination: string;
  destinationHealth: {
    reachable: boolean;
    httpStatus: number | null;
    latencyMs: number;
  };
  requestId: string | null;
}

export interface CreateUrlPayload {
  url: string;
  abUrl?: string;
  abSplitPercent?: number;
  maxClicks?: number;
  webhookUrl?: string;
  title?: string;
  customSlug?: string;
  expiresAt?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmTerm?: string;
  utmContent?: string;
}

export interface UpdateUrlPayload {
  url?: string;
  abUrl?: string | null;
  abSplitPercent?: number;
  maxClicks?: number | null;
  webhookUrl?: string | null;
  title?: string | null;
  isActive?: boolean;
  expiresAt?: string | null;
}

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:8000";

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      // ignore non-JSON bodies
    }
    throw new Error(message);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export async function fetchUrls(params?: {
  search?: string;
  status?: string;
}): Promise<{ data: ShortUrlRecord[]; cache: CacheStats }> {
  const qs = new URLSearchParams();
  if (params?.search) qs.set("search", params.search);
  if (params?.status && params.status !== "all") qs.set("status", params.status);
  const query = qs.toString() ? `?${qs.toString()}` : "";
  const res = await fetch(`${API_BASE}/api/urls${query}`);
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

export async function bulkCreateShortUrls(urls: string[]): Promise<{
  data: ShortUrlRecord[];
  errors: Array<{ index: number; error: string }>;
  summary: { requested: number; created: number; failed: number };
}> {
  const res = await fetch(`${API_BASE}/api/urls/bulk`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ urls }),
  });
  return handleResponse(res);
}

export async function updateShortUrl(
  slug: string,
  payload: UpdateUrlPayload
): Promise<{ data: ShortUrlRecord }> {
  const res = await fetch(`${API_BASE}/api/urls/${encodeURIComponent(slug)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function fetchLinkAnalytics(
  slug: string
): Promise<{ data: LinkAnalytics }> {
  const res = await fetch(
    `${API_BASE}/api/urls/${encodeURIComponent(slug)}/analytics`
  );
  return handleResponse(res);
}

export async function traceShortUrl(
  slug: string
): Promise<{ data: TraceResult }> {
  const res = await fetch(
    `${API_BASE}/api/urls/${encodeURIComponent(slug)}/trace`
  );
  return handleResponse(res);
}

export async function deleteShortUrl(slug: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/urls/${encodeURIComponent(slug)}`, {
    method: "DELETE",
  });
  return handleResponse(res);
}

export async function testLinkWebhook(slug: string): Promise<{
  data: { ok: boolean; status: number | null; deliveryId: string; signature: string | null };
}> {
  const res = await fetch(`${API_BASE}/api/urls/${encodeURIComponent(slug)}/webhook-test`, {
    method: "POST",
  });
  return handleResponse(res);
}

export interface WorkspaceAnalytics {
  totalLinks: number;
  totalClicks: number;
  uniqueVisitors: number;
  devices: Array<{ label: string; count: number }>;
  browsers: Array<{ label: string; count: number }>;
  referrers: Array<{ label: string; count: number }>;
  dailyClicks: Array<{ date: string; count: number }>;
  topLinks: ShortUrlRecord[];
  cache: CacheStats;
}

export async function fetchWorkspaceAnalytics(): Promise<{ data: WorkspaceAnalytics }> {
  const res = await fetch(`${API_BASE}/api/analytics/overview`);
  return handleResponse(res);
}
