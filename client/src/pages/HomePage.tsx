import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import {
  bulkCreateShortUrls,
  CacheStats,
  createShortUrl,
  deleteShortUrl,
  fetchLinkAnalytics,
  fetchUrls,
  LinkAnalytics,
  ShortUrlRecord,
  updateShortUrl,
} from "../api";

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function buildPreviewUrl(
  rawUrl: string,
  utm: {
    utmSource: string;
    utmMedium: string;
    utmCampaign: string;
    utmTerm: string;
    utmContent: string;
  }
): string | null {
  if (!isValidHttpUrl(rawUrl)) return null;
  const parsed = new URL(rawUrl.trim());
  const pairs: Array<[string, string]> = [
    ["utm_source", utm.utmSource],
    ["utm_medium", utm.utmMedium],
    ["utm_campaign", utm.utmCampaign],
    ["utm_term", utm.utmTerm],
    ["utm_content", utm.utmContent],
  ];
  for (const [k, v] of pairs) {
    if (v.trim()) parsed.searchParams.set(k, v.trim());
  }
  return parsed.toString();
}

export default function HomePage() {
  const [mode, setMode] = useState<"single" | "bulk">("single");
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [customSlug, setCustomSlug] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [maxClicks, setMaxClicks] = useState("");
  const [abUrl, setAbUrl] = useState("");
  const [abSplitPercent, setAbSplitPercent] = useState(50);

  const [utmSource, setUtmSource] = useState("");
  const [utmMedium, setUtmMedium] = useState("");
  const [utmCampaign, setUtmCampaign] = useState("");
  const [utmTerm, setUtmTerm] = useState("");
  const [utmContent, setUtmContent] = useState("");
  const [bulkInput, setBulkInput] = useState("");
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);

  const [showOptions, setShowOptions] = useState(false);
  const [showAb, setShowAb] = useState(false);
  const [showUtm, setShowUtm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [latestLink, setLatestLink] = useState<ShortUrlRecord | null>(null);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const [links, setLinks] = useState<ShortUrlRecord[]>([]);
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [loadingLinks, setLoadingLinks] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "paused" | "expired">("all");
  const [busySlug, setBusySlug] = useState<string | null>(null);

  const [analyticsData, setAnalyticsData] = useState<LinkAnalytics | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);

  const [editingLink, setEditingLink] = useState<ShortUrlRecord | null>(null);
  const [editUrl, setEditUrl] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [editExpiresAt, setEditExpiresAt] = useState("");
  const [editMaxClicks, setEditMaxClicks] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const loadLinks = useCallback(async () => {
    try {
      setLoadError(null);
      const res = await fetchUrls({ status: statusFilter });
      setLinks(res.data);
      setCacheStats(res.cache);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to load links.");
    } finally {
      setLoadingLinks(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadLinks();
  }, [loadLinks]);

  const utmPreview = useMemo(
    () =>
      buildPreviewUrl(url, {
        utmSource,
        utmMedium,
        utmCampaign,
        utmTerm,
        utmContent,
      }),
    [url, utmSource, utmMedium, utmCampaign, utmTerm, utmContent]
  );

  const filteredLinks = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return links;
    return links.filter(
      (item) =>
        item.slug.toLowerCase().includes(q) ||
        (item.title || "").toLowerCase().includes(q) ||
        item.originalUrl.toLowerCase().includes(q) ||
        (item.utm.utmCampaign || "").toLowerCase().includes(q)
    );
  }, [links, search]);

  const totalClicks = useMemo(
    () => links.reduce((sum, item) => sum + item.clicks, 0),
    [links]
  );
  const activeCount = useMemo(
    () => links.filter((item) => item.isActive && !item.isExpired).length,
    [links]
  );

  async function handleCopy(shortUrl: string, slug: string) {
    try {
      await navigator.clipboard.writeText(shortUrl);
      setCopiedSlug(slug);
      setTimeout(() => setCopiedSlug((prev) => (prev === slug ? null : prev)), 2000);
    } catch {
      window.prompt("Copy your short link:", shortUrl);
    }
  }

  async function handleSingleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    setBulkMessage(null);

    if (!isValidHttpUrl(url)) {
      setFormError("Please enter a valid public URL starting with http:// or https://.");
      return;
    }
    if (abUrl.trim() && !isValidHttpUrl(abUrl)) {
      setFormError("Variant B URL must be a valid http:// or https:// URL.");
      return;
    }
    if (customSlug.trim() && !/^[a-zA-Z0-9_-]{3,32}$/.test(customSlug.trim())) {
      setFormError("Custom slug must be 3-32 characters (letters, numbers, hyphens, underscores).");
      return;
    }
    if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) {
      setFormError("Expiration date/time must be in the future.");
      return;
    }

    setSubmitting(true);
    try {
      const { data } = await createShortUrl({
        url: url.trim(),
        abUrl: abUrl.trim() || undefined,
        abSplitPercent: abUrl.trim() ? abSplitPercent : undefined,
        maxClicks: maxClicks.trim() ? Number(maxClicks) : undefined,
        title: title.trim() || undefined,
        customSlug: customSlug.trim() || undefined,
        expiresAt: expiresAt ? new Date(expiresAt).toISOString() : undefined,
        utmSource: utmSource.trim() || undefined,
        utmMedium: utmMedium.trim() || undefined,
        utmCampaign: utmCampaign.trim() || undefined,
        utmTerm: utmTerm.trim() || undefined,
        utmContent: utmContent.trim() || undefined,
      });

      setLatestLink(data);
      setUrl("");
      setAbUrl("");
      setAbSplitPercent(50);
      setMaxClicks("");
      setTitle("");
      setCustomSlug("");
      setExpiresAt("");
      setUtmSource("");
      setUtmMedium("");
      setUtmCampaign("");
      setUtmTerm("");
      setUtmContent("");
      await loadLinks();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not shorten URL.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleBulkSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    setBulkMessage(null);
    const urls = bulkInput
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (urls.length === 0) {
      setFormError("Paste at least one URL (one per line).");
      return;
    }
    setSubmitting(true);
    try {
      const res = await bulkCreateShortUrls(urls);
      setBulkMessage(
        `Created ${res.summary.created} of ${res.summary.requested} links` +
          (res.summary.failed > 0 ? ` (${res.summary.failed} failed validation).` : ".")
      );
      setBulkInput("");
      await loadLinks();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Bulk shortening failed.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleActive(item: ShortUrlRecord) {
    setBusySlug(item.slug);
    try {
      await updateShortUrl(item.slug, { isActive: !item.isActive });
      await loadLinks();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to update link status.");
    } finally {
      setBusySlug(null);
    }
  }

  async function handleOpenAnalytics(slug: string) {
    setLoadingAnalytics(true);
    setAnalyticsData(null);
    try {
      const { data } = await fetchLinkAnalytics(slug);
      setAnalyticsData(data);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to load analytics.");
    } finally {
      setLoadingAnalytics(false);
    }
  }

  function openEditModal(item: ShortUrlRecord) {
    setEditingLink(item);
    setEditUrl(item.originalUrl);
    setEditTitle(item.title || "");
    setEditExpiresAt(
      item.expiresAt ? new Date(item.expiresAt).toISOString().slice(0, 16) : ""
    );
    setEditMaxClicks(item.maxClicks !== null ? String(item.maxClicks) : "");
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingLink) return;
    setSavingEdit(true);
    try {
      await updateShortUrl(editingLink.slug, {
        url: editUrl.trim(),
        title: editTitle.trim() || null,
        expiresAt: editExpiresAt ? new Date(editExpiresAt).toISOString() : null,
        maxClicks: editMaxClicks.trim() ? Number(editMaxClicks) : null,
      });
      setEditingLink(null);
      await loadLinks();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to update link.");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDelete(slug: string) {
    setBusySlug(slug);
    try {
      await deleteShortUrl(slug);
      if (latestLink?.slug === slug) setLatestLink(null);
      await loadLinks();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to delete link.");
    } finally {
      setBusySlug(null);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 font-bold text-white shadow-sm">
              S
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-slate-900">
                ShortLink
              </h1>
              <p className="text-xs text-slate-500">
                Enterprise URL Shortener, A/B Split Routing &amp; Analytics
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadLinks}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            Refresh Stats
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-8 px-4 py-8">
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-xl font-bold text-slate-900">Create Short Links</h2>
              <p className="mt-0.5 text-sm text-slate-500">
                LRU-cached redirects with A/B split testing, self-destruct click caps, and UTM tracking.
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => { setMode("single"); setFormError(null); }}
                className={`rounded-md px-3 py-1.5 transition ${
                  mode === "single" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                }`}
              >
                Single Link
              </button>
              <button
                type="button"
                onClick={() => { setMode("bulk"); setFormError(null); }}
                className={`rounded-md px-3 py-1.5 transition ${
                  mode === "bulk" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                }`}
              >
                Bulk Shorten (up to 50)
              </button>
            </div>
          </div>

          {mode === "single" ? (
            <form onSubmit={handleSingleSubmit} className="mt-5 space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row">
                <input
                  type="url"
                  required
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://example.com/your-very-long-destination-url"
                  className="flex-1 rounded-xl border border-slate-300 px-4 py-3 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
                >
                  {submitting ? "Shortening..." : "Shorten URL"}
                </button>
              </div>

              <div className="flex flex-wrap gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setShowOptions((v) => !v)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  {showOptions ? "- Hide Link Options" : "+ Title, Slug, Expiry & Click Cap"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowAb((v) => !v)}
                  className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                >
                  {showAb ? "- Hide A/B Split Test" : "+ A/B Split Testing"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowUtm((v) => !v)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  {showUtm ? "- Hide UTM Tracking" : "+ Add UTM Tracking"}
                </button>
              </div>

              {showOptions && (
                <div className="grid gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">Link Title</label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="e.g. Q1 Launch"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">Custom Slug</label>
                    <input
                      type="text"
                      value={customSlug}
                      onChange={(e) => setCustomSlug(e.target.value)}
                      placeholder="e.g. summer-sale"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">Expires At</label>
                    <input
                      type="datetime-local"
                      value={expiresAt}
                      onChange={(e) => setExpiresAt(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Max Clicks (Self-Destruct)
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={maxClicks}
                      onChange={(e) => setMaxClicks(e.target.value)}
                      placeholder="e.g. 100"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                </div>
              )}

              {showAb && (
                <div className="grid gap-4 rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-indigo-900">
                      Variant B Destination URL (optional)
                    </label>
                    <input
                      type="url"
                      value={abUrl}
                      onChange={(e) => setAbUrl(e.target.value)}
                      placeholder="https://example.com/landing-page-b"
                      className="mt-1 w-full rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-indigo-900">
                      Traffic Split: {abSplitPercent}% A / {100 - abSplitPercent}% B
                    </label>
                    <input
                      type="range"
                      min={10}
                      max={90}
                      step={5}
                      value={abSplitPercent}
                      onChange={(e) => setAbSplitPercent(Number(e.target.value))}
                      className="mt-3 w-full accent-indigo-600"
                    />
                  </div>
                </div>
              )}

              {showUtm && (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <input
                      type="text"
                      value={utmSource}
                      onChange={(e) => setUtmSource(e.target.value)}
                      placeholder="utm_source (google, newsletter)"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                    <input
                      type="text"
                      value={utmMedium}
                      onChange={(e) => setUtmMedium(e.target.value)}
                      placeholder="utm_medium (cpc, email)"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                    <input
                      type="text"
                      value={utmCampaign}
                      onChange={(e) => setUtmCampaign(e.target.value)}
                      placeholder="utm_campaign (winter_launch)"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                    <input
                      type="text"
                      value={utmTerm}
                      onChange={(e) => setUtmTerm(e.target.value)}
                      placeholder="utm_term (optional)"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                    <input
                      type="text"
                      value={utmContent}
                      onChange={(e) => setUtmContent(e.target.value)}
                      placeholder="utm_content (optional)"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm sm:col-span-2"
                    />
                  </div>
                  {utmPreview && (
                    <div className="rounded-lg border border-indigo-100 bg-indigo-50/70 p-2.5 text-xs text-indigo-900 break-all">
                      <span className="font-semibold">Destination preview: </span>
                      {utmPreview}
                    </div>
                  )}
                </div>
              )}
            </form>
          ) : (
            <form onSubmit={handleBulkSubmit} className="mt-5 space-y-3">
              <textarea
                rows={4}
                value={bulkInput}
                onChange={(e) => setBulkInput(e.target.value)}
                placeholder={"https://example.com/page-1\nhttps://example.com/page-2"}
                className="w-full rounded-xl border border-slate-300 p-3 text-sm focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {submitting ? "Processing Batch..." : "Shorten All URLs"}
              </button>
            </form>
          )}

          {formError && (
            <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
              {formError}
            </div>
          )}
          {bulkMessage && (
            <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
              {bulkMessage}
            </div>
          )}

          {latestLink && (
            <div className="mt-6 flex flex-col items-start justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                  Short Link Ready {latestLink.abDestinationUrl ? "· A/B Split Active" : ""}
                </p>
                <a
                  href={latestLink.shortUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="block truncate text-lg font-bold text-indigo-700 hover:underline"
                >
                  {latestLink.shortUrl}
                </a>
                <p className="truncate text-xs text-slate-600">
                  Redirects to: {latestLink.destinationUrl}
                </p>
                <div className="flex flex-wrap gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => handleCopy(latestLink.shortUrl, latestLink.slug)}
                    className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    {copiedSlug === latestLink.slug ? "Copied!" : "Copy Short Link"}
                  </button>
                  <a
                    href={latestLink.shortUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Test Redirect
                  </a>
                </div>
              </div>
              <img
                src={`https://api.qrserver.com/v1/create-qr-code/?size=96x96&data=${encodeURIComponent(
                  latestLink.shortUrl
                )}`}
                alt={`QR code for ${latestLink.shortUrl}`}
                className="h-24 w-24 rounded-lg border border-slate-200 bg-white p-1"
              />
            </div>
          )}
        </section>

        <section className="grid gap-4 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium text-slate-500">Total Links</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">{links.length}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium text-slate-500">Active Links</p>
            <p className="mt-1 text-2xl font-bold text-emerald-600">{activeCount}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium text-slate-500">Total Clicks</p>
            <p className="mt-1 text-2xl font-bold text-indigo-600">{totalClicks}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium text-slate-500">LRU Cache Hit Rate</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">
              {cacheStats ? `${cacheStats.hitRate}%` : "-"}
            </p>
            {cacheStats && (
              <p className="text-[11px] text-slate-400">
                {cacheStats.hits} hits / {cacheStats.misses} misses
              </p>
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="mr-2 text-lg font-bold text-slate-900">Your Links</h2>
              {(["all", "active", "paused", "expired"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`rounded-full px-3 py-1 text-xs font-medium capitalize transition ${
                    statusFilter === tab
                      ? "bg-indigo-600 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by title, slug, URL, or campaign..."
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm sm:w-72"
            />
          </div>

          {loadError && (
            <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {loadError}
            </div>
          )}

          {loadingLinks ? (
            <p className="py-10 text-center text-sm text-slate-500">Loading links...</p>
          ) : filteredLinks.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">
              No links found for this filter.
            </p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2.5 pr-4">Short Link</th>
                    <th className="py-2.5 pr-4">Destination</th>
                    <th className="py-2.5 pr-4">Clicks</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredLinks.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pr-4">
                        <div className="flex flex-wrap items-center gap-1.5 font-medium">
                          <a
                            href={item.shortUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-indigo-600 hover:underline"
                          >
                            /{item.slug}
                          </a>
                          {item.abDestinationUrl && (
                            <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[10px] font-semibold text-purple-800">
                              A/B {item.abSplitPercent}/{100 - item.abSplitPercent}
                            </span>
                          )}
                          {item.utm.utmCampaign && (
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700">
                              {item.utm.utmCampaign}
                            </span>
                          )}
                        </div>
                        {item.title && (
                          <p className="text-xs text-slate-500">{item.title}</p>
                        )}
                      </td>
                      <td className="max-w-xs truncate py-3 pr-4 text-slate-600">
                        <span title={item.destinationUrl}>{item.destinationUrl}</span>
                      </td>
                      <td className="py-3 pr-4 font-semibold text-slate-800">
                        {item.clicks}
                        {item.maxClicks !== null && (
                          <span className="text-xs font-normal text-slate-400">
                            {" "}/ {item.maxClicks}
                          </span>
                        )}
                      </td>
                      <td className="py-3 pr-4">
                        {item.isExpired ? (
                          <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-700">
                            {item.isClickLimitReached ? "Cap Reached" : "Expired"}
                          </span>
                        ) : !item.isActive ? (
                          <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                            Paused
                          </span>
                        ) : (
                          <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                            Active
                          </span>
                        )}
                      </td>
                      <td className="py-3 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleCopy(item.shortUrl, item.slug)}
                            className="rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            {copiedSlug === item.slug ? "Copied!" : "Copy"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenAnalytics(item.slug)}
                            className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                          >
                            Analytics
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(item)}
                            className="rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={busySlug === item.slug}
                            onClick={() => handleToggleActive(item)}
                            className="rounded-md border border-amber-200 px-2 py-1 text-xs font-medium text-amber-800 hover:bg-amber-50 disabled:opacity-50"
                          >
                            {item.isActive ? "Pause" : "Resume"}
                          </button>
                          <button
                            type="button"
                            disabled={busySlug === item.slug}
                            onClick={() => handleDelete(item.slug)}
                            className="rounded-md border border-red-200 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      {/* Analytics Modal */}
      {(loadingAnalytics || analyticsData) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Link Analytics {analyticsData ? `/${analyticsData.link.slug}` : ""}
                </h3>
                {analyticsData?.link.title && (
                  <p className="text-xs text-slate-500">{analyticsData.link.title}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => { setAnalyticsData(null); setLoadingAnalytics(false); }}
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                Close
              </button>
            </div>

            {loadingAnalytics ? (
              <p className="py-10 text-center text-sm text-slate-500">Loading analytics...</p>
            ) : analyticsData ? (
              <div className="mt-4 space-y-5">
                <div className="grid grid-cols-2 gap-4">
                  <div className="rounded-xl bg-slate-50 p-4">
                    <p className="text-xs text-slate-500">Total Clicks</p>
                    <p className="mt-1 text-2xl font-bold text-indigo-600">
                      {analyticsData.totalClicks}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-4">
                    <p className="text-xs text-slate-500">Unique Visitors (Hashed IP)</p>
                    <p className="mt-1 text-2xl font-bold text-emerald-600">
                      {analyticsData.uniqueVisitors}
                    </p>
                  </div>
                </div>

                {analyticsData.link.abDestinationUrl && (
                  <div className="rounded-xl border border-purple-200 bg-purple-50/50 p-4">
                    <h4 className="text-xs font-semibold uppercase text-purple-900">
                      A/B Split Test Results ({analyticsData.link.abSplitPercent}% A /{" "}
                      {100 - analyticsData.link.abSplitPercent}% B)
                    </h4>
                    <div className="mt-2 grid grid-cols-2 gap-3 text-sm">
                      {["A", "B"].map((v) => {
                        const hit = analyticsData.variants.find((x) => x.label === v)?.count ?? 0;
                        return (
                          <div key={v} className="rounded-lg bg-white p-3 shadow-sm">
                            <p className="text-xs font-semibold text-slate-500">Variant {v}</p>
                            <p className="text-xl font-bold text-purple-700">{hit} clicks</p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div>
                  <h4 className="text-xs font-semibold uppercase text-slate-500">
                    7-Day Click Trend
                  </h4>
                  {analyticsData.dailyClicks.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-400">No clicks recorded in the last 7 days.</p>
                  ) : (
                    <div className="mt-2 space-y-1.5">
                      {analyticsData.dailyClicks.map((d) => (
                        <div key={d.date} className="flex items-center gap-3 text-xs">
                          <span className="w-24 text-slate-500">{d.date}</span>
                          <div className="h-2.5 flex-1 rounded-full bg-slate-100">
                            <div
                              className="h-2.5 rounded-full bg-indigo-600"
                              style={{
                                width: `${Math.max(
                                  8,
                                  Math.round((d.count / Math.max(1, analyticsData.totalClicks)) * 100)
                                )}%`,
                              }}
                            />
                          </div>
                          <span className="w-8 text-right font-semibold">{d.count}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  {[
                    { title: "Devices", rows: analyticsData.devices },
                    { title: "Browsers", rows: analyticsData.browsers },
                    { title: "Top Referrers", rows: analyticsData.referrers },
                  ].map((section) => (
                    <div key={section.title} className="rounded-xl border border-slate-200 p-3">
                      <h4 className="text-xs font-semibold uppercase text-slate-500">
                        {section.title}
                      </h4>
                      {section.rows.length === 0 ? (
                        <p className="mt-2 text-xs text-slate-400">No data yet</p>
                      ) : (
                        <ul className="mt-2 space-y-1 text-xs">
                          {section.rows.map((r) => (
                            <li key={r.label} className="flex justify-between">
                              <span className="truncate text-slate-700">{r.label}</span>
                              <span className="font-semibold text-slate-900">{r.count}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Dynamic Edit Modal */}
      {editingLink && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl"
          >
            <h3 className="text-lg font-bold text-slate-900">Edit /{editingLink.slug}</h3>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Title</label>
              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Destination URL</label>
              <input
                type="url"
                required
                value={editUrl}
                onChange={(e) => setEditUrl(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700">Expiration</label>
                <input
                  type="datetime-local"
                  value={editExpiresAt}
                  onChange={(e) => setEditExpiresAt(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Max Clicks</label>
                <input
                  type="number"
                  min={1}
                  value={editMaxClicks}
                  onChange={(e) => setEditMaxClicks(e.target.value)}
                  placeholder="Unlimited"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingLink(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {savingEdit ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
