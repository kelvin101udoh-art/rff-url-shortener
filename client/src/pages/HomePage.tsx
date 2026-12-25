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
  TraceResult,
  traceShortUrl,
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

function getHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, "");
  } catch {
    return "link";
  }
}

function getFaviconUrl(rawUrl: string): string | null {
  try {
    const host = new URL(rawUrl).hostname;
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`;
  } catch {
    return null;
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

function formatRelativeDate(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

export default function HomePage() {
  const [dark, setDark] = useState(true);
  const [toast, setToast] = useState<string | null>(null);

  // Composer state
  const [mode, setMode] = useState<"single" | "ab" | "bulk">("single");
  const [url, setUrl] = useState("");
  const [customSlug, setCustomSlug] = useState("");
  const [title, setTitle] = useState("");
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

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showUtm, setShowUtm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Directory state
  const [latestLink, setLatestLink] = useState<ShortUrlRecord | null>(null);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const [links, setLinks] = useState<ShortUrlRecord[]>([]);
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [loadingLinks, setLoadingLinks] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "paused" | "expired">("all");
  const [sortBy, setSortBy] = useState<"newest" | "clicks">("newest");
  const [busySlug, setBusySlug] = useState<string | null>(null);

  // Modals
  const [analyticsData, setAnalyticsData] = useState<LinkAnalytics | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);

  const [traceData, setTraceData] = useState<TraceResult | null>(null);
  const [tracingSlug, setTracingSlug] = useState<string | null>(null);

  const [qrLink, setQrLink] = useState<ShortUrlRecord | null>(null);

  const [editingLink, setEditingLink] = useState<ShortUrlRecord | null>(null);
  const [editUrl, setEditUrl] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [editExpiresAt, setEditExpiresAt] = useState("");
  const [editMaxClicks, setEditMaxClicks] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const showToast = useCallback((message: string) => {
    setToast(message);
    setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 2600);
  }, []);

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

  const visibleLinks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = !q
      ? links
      : links.filter(
          (item) =>
            item.slug.toLowerCase().includes(q) ||
            (item.title || "").toLowerCase().includes(q) ||
            item.originalUrl.toLowerCase().includes(q) ||
            (item.utm.utmCampaign || "").toLowerCase().includes(q)
        );

    return [...filtered].sort((a, b) =>
      sortBy === "clicks"
        ? b.clicks - a.clicks
        : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }, [links, search, sortBy]);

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
      showToast(`Copied ${shortUrl}`);
      setTimeout(() => setCopiedSlug((prev) => (prev === slug ? null : prev)), 1800);
    } catch {
      window.prompt("Copy your short link:", shortUrl);
    }
  }

  async function handleSingleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (!isValidHttpUrl(url)) {
      setFormError("Please enter a valid destination URL starting with http:// or https://.");
      return;
    }
    if (mode === "ab" && !isValidHttpUrl(abUrl)) {
      setFormError("Please enter a valid Variant B destination URL for A/B split testing.");
      return;
    }
    if (customSlug.trim() && !/^[a-zA-Z0-9_-]{3,32}$/.test(customSlug.trim())) {
      setFormError("Custom alias must be 3 to 32 characters using letters, numbers, hyphens, or underscores.");
      return;
    }
    if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) {
      setFormError("Expiration date and time must be in the future.");
      return;
    }

    setSubmitting(true);
    try {
      const { data } = await createShortUrl({
        url: url.trim(),
        abUrl: mode === "ab" && abUrl.trim() ? abUrl.trim() : undefined,
        abSplitPercent: mode === "ab" ? abSplitPercent : undefined,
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
      showToast(`Created /${data.slug}`);
      await loadLinks();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not create short link.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleBulkSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const urls = bulkInput
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (urls.length === 0) {
      setFormError("Paste at least one destination URL (one per line).");
      return;
    }
    setSubmitting(true);
    try {
      const res = await bulkCreateShortUrls(urls);
      setBulkInput("");
      showToast(
        `Created ${res.summary.created} of ${res.summary.requested} links` +
          (res.summary.failed > 0 ? ` (${res.summary.failed} failed)` : "")
      );
      await loadLinks();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Bulk import failed.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleActive(item: ShortUrlRecord) {
    setBusySlug(item.slug);
    try {
      await updateShortUrl(item.slug, { isActive: !item.isActive });
      showToast(item.isActive ? `Paused /${item.slug}` : `Resumed /${item.slug}`);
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

  async function handleRunTrace(slug: string) {
    setTracingSlug(slug);
    try {
      const { data } = await traceShortUrl(slug);
      setTraceData(data);
      await loadLinks();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Link health probe failed.");
    } finally {
      setTracingSlug(null);
    }
  }

  function handleExportCsv(data: LinkAnalytics) {
    const lines = [
      ["Metric", "Label", "Count"],
      ["Summary", "Total Clicks", String(data.totalClicks)],
      ["Summary", "Unique Visitors", String(data.uniqueVisitors)],
      ...data.dailyClicks.map((d) => ["Daily", d.date, String(d.count)]),
      ...data.devices.map((d) => ["Device", d.label, String(d.count)]),
      ...data.browsers.map((b) => ["Browser", b.label, String(b.count)]),
      ...data.referrers.map((r) => ["Referrer", r.label, String(r.count)]),
      ...data.variants.map((v) => ["A/B Variant", `Variant ${v.label}`, String(v.count)]),
    ];
    const csv = lines.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const dlUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = dlUrl;
    a.download = `velo-${data.link.slug}-analytics.csv`;
    a.click();
    URL.revokeObjectURL(dlUrl);
    showToast(`Exported /${data.link.slug} analytics CSV`);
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
      showToast(`Updated /${editingLink.slug}`);
      setEditingLink(null);
      await loadLinks();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to save link changes.");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDelete(slug: string) {
    setBusySlug(slug);
    try {
      await deleteShortUrl(slug);
      if (latestLink?.slug === slug) setLatestLink(null);
      showToast(`Deleted /${slug}`);
      await loadLinks();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to delete link.");
    } finally {
      setBusySlug(null);
    }
  }

  // Velo Theme Tokens
  const pageBg = dark ? "bg-velo-dark text-slate-100" : "bg-velo-light text-slate-900";
  const surface = dark
    ? "bg-[#0E131D]/90 border-slate-800/90 backdrop-blur-sm"
    : "bg-white/95 border-slate-200/90 backdrop-blur-sm";
  const subtleSurface = dark
    ? "bg-[#090D14] border-slate-800"
    : "bg-slate-50 border-slate-200";
  const inputCls = dark
    ? "bg-[#090D14] border-slate-700/80 text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:ring-emerald-500/20"
    : "bg-white border-slate-300 text-slate-900 placeholder-slate-400 focus:border-emerald-600 focus:ring-emerald-200";
  const mutedText = dark ? "text-slate-400" : "text-slate-500";
  const btnSecondary = dark
    ? "border-slate-700/80 bg-slate-800/70 text-slate-200 hover:bg-slate-800"
    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50";

  return (
    <div className={`min-h-screen transition-colors duration-200 ${pageBg}`}>
      {/* Velo Navigation Bar */}
      <header
        className={`sticky top-0 z-30 border-b backdrop-blur-md ${
          dark ? "border-slate-800/80 bg-[#07090E]/85" : "border-slate-200 bg-white/85"
        }`}
      >
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-emerald-500/40 bg-[#0B0F17] shadow-lg shadow-emerald-500/15">
              <svg className="h-5 w-5" viewBox="0 0 64 64" fill="none">
                <defs>
                  <linearGradient id="veloNavGrad" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#10B981" />
                    <stop offset="100%" stopColor="#06B6D4" />
                  </linearGradient>
                </defs>
                <path d="M14 16L29 48H35L50 16H42L32 38L22 16H14Z" fill="url(#veloNavGrad)" />
                <circle cx="49" cy="46" r="5" fill="#10B981" />
              </svg>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-extrabold tracking-tight">Velo</h1>
                <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                  Workspace
                </span>
              </div>
              <p className={`text-[11px] ${mutedText}`}>
                Link Management, Traffic Splitting &amp; Campaign Analytics
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div
              className={`hidden items-center gap-2 rounded-full border px-3 py-1 text-xs sm:flex ${subtleSurface}`}
            >
              <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.85)]" />
              <span className={mutedText}>Edge Cache:</span>
              <span className="font-mono font-semibold text-emerald-400">
                {cacheStats ? `${cacheStats.hitRate}% HIT` : "Ready"}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${btnSecondary}`}
              title="Switch Theme"
            >
              {dark ? "Light Mode" : "Dark Mode"}
            </button>

            <button
              type="button"
              onClick={loadLinks}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${btnSecondary}`}
            >
              Refresh
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
        {/* Workspace Overview Metrics */}
        <section className="grid gap-4 sm:grid-cols-4">
          <div className={`rounded-2xl border p-4 shadow-sm ${surface}`}>
            <p className={`text-xs font-medium ${mutedText}`}>Total Links</p>
            <p className="mt-1.5 text-2xl font-bold tracking-tight">{links.length}</p>
            <p className={`mt-1 text-[11px] ${mutedText}`}>Saved in workspace</p>
          </div>
          <div className={`rounded-2xl border p-4 shadow-sm ${surface}`}>
            <p className={`text-xs font-medium ${mutedText}`}>Active Links</p>
            <p className="mt-1.5 text-2xl font-bold tracking-tight text-emerald-400">
              {activeCount}
            </p>
            <p className={`mt-1 text-[11px] ${mutedText}`}>Live and redirecting</p>
          </div>
          <div className={`rounded-2xl border p-4 shadow-sm ${surface}`}>
            <p className={`text-xs font-medium ${mutedText}`}>Total Clicks</p>
            <p className="mt-1.5 text-2xl font-bold tracking-tight text-cyan-400">
              {totalClicks}
            </p>
            <p className={`mt-1 text-[11px] ${mutedText}`}>Tracked engagements</p>
          </div>
          <div className={`rounded-2xl border p-4 shadow-sm ${surface}`}>
            <div className="flex items-center justify-between">
              <p className={`text-xs font-medium ${mutedText}`}>Cache Hit Rate</p>
              <span className="font-mono text-[11px] font-semibold text-emerald-400">
                {cacheStats ? `${cacheStats.size}/${cacheStats.maxSize}` : "0/1000"}
              </span>
            </div>
            <p className="mt-1.5 text-2xl font-bold tracking-tight">
              {cacheStats ? `${cacheStats.hitRate}%` : "0%"}
            </p>
            <div className={`mt-2 h-1.5 w-full overflow-hidden rounded-full ${dark ? "bg-slate-800" : "bg-slate-200"}`}>
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-cyan-400 transition-all duration-500"
                style={{ width: `${cacheStats?.hitRate ?? 0}%` }}
              />
            </div>
          </div>
        </section>

        {/* Link Composer */}
        <section className={`rounded-2xl border p-6 shadow-sm ${surface}`}>
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-lg font-bold tracking-tight">Create a short link</h2>
              <p className={`text-xs ${mutedText}`}>
                Shorten long URLs with custom aliases, traffic splits, expiration rules, and UTM tracking.
              </p>
            </div>
            <div className={`inline-flex rounded-xl border p-1 text-xs font-medium ${subtleSurface}`}>
              {[
                { id: "single", label: "Short Link" },
                { id: "ab", label: "A/B Split" },
                { id: "bulk", label: "Bulk Import" },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setMode(tab.id as "single" | "ab" | "bulk");
                    setFormError(null);
                  }}
                  className={`rounded-lg px-3 py-1.5 transition ${
                    mode === tab.id
                      ? "bg-emerald-600 text-white shadow-sm"
                      : `${mutedText} hover:text-emerald-400`
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {mode !== "bulk" ? (
            <form onSubmit={handleSingleSubmit} className="mt-5 space-y-4">
              <div className="grid gap-3 md:grid-cols-12">
                <div className="md:col-span-6">
                  <label className={`mb-1 block text-[11px] font-semibold uppercase tracking-wider ${mutedText}`}>
                    Destination URL {mode === "ab" ? "(Variant A)" : ""}
                  </label>
                  <input
                    type="url"
                    required
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://example.com/your-long-campaign-url"
                    className={`w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none focus:ring-2 ${inputCls}`}
                  />
                </div>
                <div className="md:col-span-4">
                  <label className={`mb-1 block text-[11px] font-semibold uppercase tracking-wider ${mutedText}`}>
                    Custom Alias (Optional)
                  </label>
                  <div className={`flex items-center overflow-hidden rounded-xl border focus-within:ring-2 ${inputCls}`}>
                    <span className={`border-r px-3 py-2.5 font-mono text-xs ${dark ? "border-slate-700 text-slate-400" : "border-slate-200 text-slate-500"}`}>
                      /
                    </span>
                    <input
                      type="text"
                      value={customSlug}
                      onChange={(e) => setCustomSlug(e.target.value)}
                      placeholder="custom-back-half"
                      className="w-full bg-transparent px-3 py-2.5 text-sm outline-none"
                    />
                  </div>
                </div>
                <div className="flex items-end md:col-span-2">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-emerald-600/20 transition hover:from-emerald-500 hover:to-teal-500 disabled:opacity-60"
                  >
                    {submitting ? "Creating..." : "Create Link"}
                  </button>
                </div>
              </div>

              {mode === "ab" && (
                <div className={`grid gap-4 rounded-xl border p-4 sm:grid-cols-3 ${dark ? "border-cyan-500/30 bg-cyan-950/20" : "border-cyan-200 bg-cyan-50/60"}`}>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-cyan-400">
                      Variant B Destination URL
                    </label>
                    <input
                      type="url"
                      required
                      value={abUrl}
                      onChange={(e) => setAbUrl(e.target.value)}
                      placeholder="https://example.com/landing-page-b"
                      className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-cyan-400">
                      Traffic Split: {abSplitPercent}% A / {100 - abSplitPercent}% B
                    </label>
                    <input
                      type="range"
                      min={10}
                      max={90}
                      step={5}
                      value={abSplitPercent}
                      onChange={(e) => setAbSplitPercent(Number(e.target.value))}
                      className="mt-3 w-full accent-cyan-500"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${btnSecondary}`}
                >
                  {showAdvanced ? "Hide Link Settings" : "+ Title, Expiration & Click Limit"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowUtm((v) => !v)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${btnSecondary}`}
                >
                  {showUtm ? "Hide UTM Builder" : "+ Campaign Parameters (UTM)"}
                </button>
              </div>

              {showAdvanced && (
                <div className={`grid gap-3 rounded-xl border p-4 sm:grid-cols-3 ${subtleSurface}`}>
                  <div>
                    <label className={`block text-xs font-medium ${mutedText}`}>Link Title</label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="e.g. Spring Launch Banner"
                      className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`}
                    />
                  </div>
                  <div>
                    <label className={`block text-xs font-medium ${mutedText}`}>Expiration Date</label>
                    <input
                      type="datetime-local"
                      value={expiresAt}
                      onChange={(e) => setExpiresAt(e.target.value)}
                      className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`}
                    />
                  </div>
                  <div>
                    <label className={`block text-xs font-medium ${mutedText}`}>Click Limit</label>
                    <input
                      type="number"
                      min={1}
                      value={maxClicks}
                      onChange={(e) => setMaxClicks(e.target.value)}
                      placeholder="Unlimited"
                      className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`}
                    />
                  </div>
                </div>
              )}

              {showUtm && (
                <div className={`space-y-3 rounded-xl border p-4 ${subtleSurface}`}>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <input type="text" value={utmSource} onChange={(e) => setUtmSource(e.target.value)} placeholder="utm_source (google, newsletter)" className={`rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`} />
                    <input type="text" value={utmMedium} onChange={(e) => setUtmMedium(e.target.value)} placeholder="utm_medium (cpc, email)" className={`rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`} />
                    <input type="text" value={utmCampaign} onChange={(e) => setUtmCampaign(e.target.value)} placeholder="utm_campaign (spring_sale)" className={`rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`} />
                    <input type="text" value={utmTerm} onChange={(e) => setUtmTerm(e.target.value)} placeholder="utm_term (optional)" className={`rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`} />
                    <input type="text" value={utmContent} onChange={(e) => setUtmContent(e.target.value)} placeholder="utm_content (optional)" className={`rounded-lg border px-3 py-2 text-sm outline-none sm:col-span-2 ${inputCls}`} />
                  </div>
                  {utmPreview && (
                    <div className={`rounded-lg border p-2.5 text-xs break-all ${dark ? "border-emerald-500/30 bg-emerald-950/30 text-emerald-200" : "border-emerald-200 bg-emerald-50 text-emerald-900"}`}>
                      <span className="font-semibold">Tagged Destination: </span>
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
                placeholder={"https://example.com/campaign-1\nhttps://example.com/campaign-2\nhttps://example.com/campaign-3"}
                className={`w-full rounded-xl border p-3.5 text-sm outline-none focus:ring-2 ${inputCls}`}
              />
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-5 py-2.5 text-sm font-semibold text-white hover:from-emerald-500 hover:to-teal-500 disabled:opacity-60"
              >
                {submitting ? "Importing Links..." : "Shorten Batch (Up to 50)"}
              </button>
            </form>
          )}

          {formError && (
            <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-400">
              {formError}
            </div>
          )}

          {latestLink && (
            <div className={`mt-5 flex flex-col items-start justify-between gap-4 rounded-xl border p-4 sm:flex-row sm:items-center ${dark ? "border-emerald-500/35 bg-emerald-950/20" : "border-emerald-200 bg-emerald-50/70"}`}>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                  Short Link Active
                </p>
                <a
                  href={latestLink.shortUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="block truncate font-mono text-lg font-bold text-emerald-400 hover:underline"
                >
                  {latestLink.shortUrl}
                </a>
                <p className={`truncate text-xs ${mutedText}`}>{latestLink.destinationUrl}</p>
                <div className="flex flex-wrap gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => handleCopy(latestLink.shortUrl, latestLink.slug)}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                  >
                    {copiedSlug === latestLink.slug ? "Copied!" : "Copy Short Link"}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRunTrace(latestLink.slug)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${btnSecondary}`}
                  >
                    Check Health &amp; Speed
                  </button>
                  <a
                    href={latestLink.shortUrl}
                    target="_blank"
                    rel="noreferrer"
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${btnSecondary}`}
                  >
                    Test Redirect
                  </a>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setQrLink(latestLink)}
                className="shrink-0 rounded-xl bg-white p-1.5 shadow-sm transition hover:scale-105"
                title="Open QR Code"
              >
                <img
                  src={`https://api.qrserver.com/v1/create-qr-code/?size=84x84&data=${encodeURIComponent(latestLink.shortUrl)}`}
                  alt="QR Code"
                  className="h-20 w-20"
                />
              </button>
            </div>
          )}
        </section>

        {/* Branded Links Directory */}
        <section className={`rounded-2xl border p-6 shadow-sm ${surface}`}>
          <div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="mr-1 text-base font-bold">Branded Links</h2>
              {(["all", "active", "paused", "expired"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium capitalize transition ${
                    statusFilter === tab
                      ? "bg-emerald-600 text-white"
                      : `${subtleSurface} border ${mutedText} hover:text-emerald-400`
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search title, alias, URL, campaign..."
                className={`w-full rounded-lg border px-3 py-1.5 text-xs outline-none sm:w-64 ${inputCls}`}
              />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as "newest" | "clicks")}
                className={`rounded-lg border px-2.5 py-1.5 text-xs outline-none ${inputCls}`}
              >
                <option value="newest">Sort: Newest</option>
                <option value="clicks">Sort: Most Clicked</option>
              </select>
            </div>
          </div>

          {loadError && (
            <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">
              {loadError}
            </div>
          )}

          {loadingLinks ? (
            <p className={`py-12 text-center text-sm ${mutedText}`}>Loading links...</p>
          ) : visibleLinks.length === 0 ? (
            <div className={`mt-6 rounded-xl border border-dashed py-12 text-center ${dark ? "border-slate-800" : "border-slate-300"}`}>
              <p className="text-sm font-medium">No links found</p>
              <p className={`mt-1 text-xs ${mutedText}`}>
                Paste a destination URL above to create your first short link.
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              {visibleLinks.map((item) => {
                const favicon = getFaviconUrl(item.originalUrl);
                const capPct =
                  item.maxClicks && item.maxClicks > 0
                    ? Math.min(100, Math.round((item.clicks / item.maxClicks) * 100))
                    : null;

                return (
                  <div
                    key={item.id}
                    className={`flex flex-col justify-between gap-4 rounded-xl border p-4 transition sm:flex-row sm:items-center ${
                      dark
                        ? "border-slate-800/90 bg-[#0A0E16] hover:border-emerald-500/40"
                        : "border-slate-200 bg-white hover:border-emerald-300 hover:shadow-sm"
                    }`}
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3.5">
                      <div
                        className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${subtleSurface}`}
                      >
                        {favicon ? (
                          <img src={favicon} alt="" className="h-5 w-5 rounded-sm" />
                        ) : (
                          <span className="text-xs font-bold uppercase text-emerald-400">
                            {getHostname(item.originalUrl).slice(0, 2)}
                          </span>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <a
                            href={item.shortUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="font-mono text-sm font-bold text-emerald-400 hover:underline"
                          >
                            /{item.slug}
                          </a>
                          <button
                            type="button"
                            onClick={() => handleCopy(item.shortUrl, item.slug)}
                            className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${btnSecondary}`}
                          >
                            {copiedSlug === item.slug ? "Copied" : "Copy"}
                          </button>

                          {item.isExpired ? (
                            <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] font-semibold text-red-400">
                              {item.isClickLimitReached ? "Limit Reached" : "Expired"}
                            </span>
                          ) : !item.isActive ? (
                            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-400">
                              Paused
                            </span>
                          ) : (
                            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-400">
                              Active
                            </span>
                          )}

                          {item.abDestinationUrl && (
                            <span className="rounded-full bg-cyan-500/15 px-2 py-0.5 text-[11px] font-semibold text-cyan-400">
                              A/B {item.abSplitPercent}/{100 - item.abSplitPercent}
                            </span>
                          )}
                          {item.utm.utmCampaign && (
                            <span className="rounded-full bg-teal-500/15 px-2 py-0.5 text-[11px] font-medium text-teal-300">
                              utm:{item.utm.utmCampaign}
                            </span>
                          )}
                        </div>

                        <p className={`mt-1 truncate text-xs ${mutedText}`} title={item.destinationUrl}>
                          {item.title ? (
                            <strong className={dark ? "text-slate-200" : "text-slate-700"}>
                              {item.title} |{" "}
                            </strong>
                          ) : null}
                          {item.destinationUrl}
                        </p>

                        <div className={`mt-1.5 flex flex-wrap items-center gap-3 text-[11px] ${mutedText}`}>
                          <span>Created {formatRelativeDate(item.createdAt)}</span>
                          {item.expiresAt && (
                            <span>Expires {new Date(item.expiresAt).toLocaleDateString()}</span>
                          )}
                          {capPct !== null && (
                            <div className="flex items-center gap-1.5">
                              <span>
                                Limit: {item.clicks}/{item.maxClicks}
                              </span>
                              <div className={`h-1.5 w-16 overflow-hidden rounded-full ${dark ? "bg-slate-800" : "bg-slate-200"}`}>
                                <div
                                  className={`h-full ${capPct >= 100 ? "bg-red-500" : "bg-emerald-500"}`}
                                  style={{ width: `${capPct}%` }}
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                      <button
                        type="button"
                        onClick={() => handleOpenAnalytics(item.slug)}
                        className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                          dark
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                            : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                        }`}
                      >
                        <span>{item.clicks}</span>
                        <span className="font-normal opacity-80">clicks</span>
                      </button>

                      <button
                        type="button"
                        disabled={tracingSlug === item.slug}
                        onClick={() => handleRunTrace(item.slug)}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${btnSecondary}`}
                        title="Check Redirect Latency, Cache Status, and Destination Health"
                      >
                        {tracingSlug === item.slug ? "..." : "Health"}
                      </button>

                      <button
                        type="button"
                        onClick={() => setQrLink(item)}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${btnSecondary}`}
                      >
                        QR
                      </button>

                      <button
                        type="button"
                        onClick={() => openEditModal(item)}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${btnSecondary}`}
                      >
                        Edit
                      </button>

                      <button
                        type="button"
                        disabled={busySlug === item.slug}
                        onClick={() => handleToggleActive(item)}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                          dark
                            ? "border-amber-500/30 text-amber-400 hover:bg-amber-500/10"
                            : "border-amber-200 text-amber-700 hover:bg-amber-50"
                        }`}
                      >
                        {item.isActive ? "Pause" : "Resume"}
                      </button>

                      <button
                        type="button"
                        disabled={busySlug === item.slug}
                        onClick={() => handleDelete(item.slug)}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                          dark
                            ? "border-red-500/30 text-red-400 hover:bg-red-500/10"
                            : "border-red-200 text-red-600 hover:bg-red-50"
                        }`}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>

      {/* Link Health & Redirect Speed Inspector Modal */}
      {traceData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
          <div className={`w-full max-w-lg rounded-2xl border p-6 shadow-2xl ${surface}`}>
            <div className="flex items-center justify-between border-b border-slate-800/50 pb-3">
              <div>
                <h3 className="text-base font-bold">Link Health &amp; Redirect Inspector</h3>
                <p className={`font-mono text-xs ${mutedText}`}>/{traceData.slug}</p>
              </div>
              <button
                type="button"
                onClick={() => setTraceData(null)}
                className={`rounded-lg border px-2.5 py-1 text-xs ${btnSecondary}`}
              >
                Close
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className={`rounded-xl border p-3.5 ${subtleSurface}`}>
                <p className={`text-[11px] uppercase ${mutedText}`}>Cache Status</p>
                <p className={`mt-1 font-mono text-lg font-bold ${traceData.cacheStatus === "HIT" ? "text-emerald-400" : "text-amber-400"}`}>
                  {traceData.cacheStatus}
                </p>
              </div>
              <div className={`rounded-xl border p-3.5 ${subtleSurface}`}>
                <p className={`text-[11px] uppercase ${mutedText}`}>Lookup Latency</p>
                <p className="mt-1 font-mono text-lg font-bold text-cyan-400">{traceData.lookupMs} ms</p>
              </div>
              <div className={`rounded-xl border p-3.5 ${subtleSurface}`}>
                <p className={`text-[11px] uppercase ${mutedText}`}>Destination Status</p>
                <p className={`mt-1 text-sm font-bold ${traceData.destinationHealth.reachable ? "text-emerald-400" : "text-red-400"}`}>
                  {traceData.destinationHealth.reachable
                    ? `HTTP ${traceData.destinationHealth.httpStatus} (${traceData.destinationHealth.latencyMs}ms)`
                    : `Unreachable (${traceData.destinationHealth.httpStatus ?? "Timeout"})`}
                </p>
              </div>
              <div className={`rounded-xl border p-3.5 ${subtleSurface}`}>
                <p className={`text-[11px] uppercase ${mutedText}`}>Routing State</p>
                <p className="mt-1 text-sm font-bold">
                  {traceData.status.toUpperCase()} (Variant {traceData.selectedVariant})
                </p>
              </div>
            </div>

            <div className={`mt-3 rounded-xl border p-3 text-xs ${subtleSurface}`}>
              <p className={`text-[11px] uppercase ${mutedText}`}>Resolved Destination</p>
              <p className="mt-1 break-all font-mono">{traceData.resolvedDestination}</p>
              {traceData.requestId && (
                <p className={`mt-2 font-mono text-[10px] ${mutedText}`}>
                  Request ID: {traceData.requestId}
                </p>
              )}
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={tracingSlug === traceData.slug}
                onClick={() => handleRunTrace(traceData.slug)}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
              >
                {tracingSlug === traceData.slug ? "Checking..." : "Re-run Check"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Click Analytics Modal + CSV Export */}
      {(loadingAnalytics || analyticsData) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
          <div className={`max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border p-6 shadow-2xl ${surface}`}>
            <div className="flex items-center justify-between border-b border-slate-800/50 pb-3">
              <div>
                <h3 className="text-base font-bold">
                  Click Analytics {analyticsData ? `/${analyticsData.link.slug}` : ""}
                </h3>
                {analyticsData?.link.title && (
                  <p className={`text-xs ${mutedText}`}>{analyticsData.link.title}</p>
                )}
              </div>
              <div className="flex items-center gap-2">
                {analyticsData && (
                  <button
                    type="button"
                    onClick={() => handleExportCsv(analyticsData)}
                    className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-500"
                  >
                    Export CSV
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setAnalyticsData(null);
                    setLoadingAnalytics(false);
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-xs ${btnSecondary}`}
                >
                  Close
                </button>
              </div>
            </div>

            {loadingAnalytics ? (
              <p className={`py-10 text-center text-sm ${mutedText}`}>Loading analytics...</p>
            ) : analyticsData ? (
              <div className="mt-4 space-y-5">
                <div className="grid grid-cols-2 gap-4">
                  <div className={`rounded-xl border p-4 ${subtleSurface}`}>
                    <p className={`text-xs ${mutedText}`}>Total Clicks</p>
                    <p className="mt-1 text-2xl font-bold text-cyan-400">
                      {analyticsData.totalClicks}
                    </p>
                  </div>
                  <div className={`rounded-xl border p-4 ${subtleSurface}`}>
                    <p className={`text-xs ${mutedText}`}>Unique Visitors</p>
                    <p className="mt-1 text-2xl font-bold text-emerald-400">
                      {analyticsData.uniqueVisitors}
                    </p>
                  </div>
                </div>

                {analyticsData.link.abDestinationUrl && (
                  <div className={`rounded-xl border p-4 ${dark ? "border-cyan-500/30 bg-cyan-950/20" : "border-cyan-200 bg-cyan-50"}`}>
                    <h4 className="text-xs font-semibold uppercase text-cyan-400">
                      A/B Traffic Split ({analyticsData.link.abSplitPercent}% A / {100 - analyticsData.link.abSplitPercent}% B)
                    </h4>
                    <div className="mt-2 grid grid-cols-2 gap-3">
                      {["A", "B"].map((v) => {
                        const hit = analyticsData.variants.find((x) => x.label === v)?.count ?? 0;
                        return (
                          <div key={v} className={`rounded-lg border p-3 ${surface}`}>
                            <p className={`text-xs ${mutedText}`}>Variant {v}</p>
                            <p className="text-xl font-bold text-cyan-400">{hit} clicks</p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div>
                  <h4 className={`text-xs font-semibold uppercase ${mutedText}`}>7-Day Click Activity</h4>
                  {analyticsData.dailyClicks.length === 0 ? (
                    <p className={`mt-2 text-xs ${mutedText}`}>No clicks recorded in the last 7 days.</p>
                  ) : (
                    <div className="mt-2 space-y-2">
                      {analyticsData.dailyClicks.map((d) => (
                        <div key={d.date} className="flex items-center gap-3 text-xs">
                          <span className={`w-24 font-mono ${mutedText}`}>{d.date}</span>
                          <div className={`h-2.5 flex-1 rounded-full ${dark ? "bg-slate-800" : "bg-slate-200"}`}>
                            <div
                              className="h-2.5 rounded-full bg-gradient-to-r from-emerald-500 to-cyan-400"
                              style={{
                                width: `${Math.max(8, Math.round((d.count / Math.max(1, analyticsData.totalClicks)) * 100))}%`,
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
                    <div key={section.title} className={`rounded-xl border p-3.5 ${subtleSurface}`}>
                      <h4 className={`text-xs font-semibold uppercase ${mutedText}`}>{section.title}</h4>
                      {section.rows.length === 0 ? (
                        <p className={`mt-2 text-xs ${mutedText}`}>No data yet</p>
                      ) : (
                        <ul className="mt-2 space-y-1.5 text-xs">
                          {section.rows.map((r) => (
                            <li key={r.label} className="flex justify-between gap-2">
                              <span className="truncate">{r.label}</span>
                              <span className="font-semibold text-emerald-400">{r.count}</span>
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

      {/* QR Code Modal */}
      {qrLink && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
          <div className={`w-full max-w-sm rounded-2xl border p-6 text-center shadow-2xl ${surface}`}>
            <h3 className="text-base font-bold">QR Code for /{qrLink.slug}</h3>
            <p className={`mt-1 truncate font-mono text-xs ${mutedText}`}>{qrLink.shortUrl}</p>
            <div className="mx-auto my-5 inline-block rounded-2xl bg-white p-4 shadow-md">
              <img
                src={`https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(qrLink.shortUrl)}`}
                alt={`QR code for ${qrLink.shortUrl}`}
                className="h-48 w-48"
              />
            </div>
            <div className="flex justify-center gap-2">
              <a
                href={`https://api.qrserver.com/v1/create-qr-code/?size=512x512&format=png&data=${encodeURIComponent(qrLink.shortUrl)}`}
                download={`velo-${qrLink.slug}-qr.png`}
                target="_blank"
                rel="noreferrer"
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                Download PNG
              </a>
              <button
                type="button"
                onClick={() => setQrLink(null)}
                className={`rounded-xl border px-4 py-2 text-xs font-semibold ${btnSecondary}`}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Link Modal */}
      {editingLink && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
          <form onSubmit={handleSaveEdit} className={`w-full max-w-md space-y-4 rounded-2xl border p-6 shadow-2xl ${surface}`}>
            <h3 className="text-base font-bold">Edit /{editingLink.slug}</h3>
            <div>
              <label className={`block text-xs font-medium ${mutedText}`}>Link Title</label>
              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`}
              />
            </div>
            <div>
              <label className={`block text-xs font-medium ${mutedText}`}>Destination URL</label>
              <input
                type="url"
                required
                value={editUrl}
                onChange={(e) => setEditUrl(e.target.value)}
                className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={`block text-xs font-medium ${mutedText}`}>Expiration Date</label>
                <input
                  type="datetime-local"
                  value={editExpiresAt}
                  onChange={(e) => setEditExpiresAt(e.target.value)}
                  className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`}
                />
              </div>
              <div>
                <label className={`block text-xs font-medium ${mutedText}`}>Click Limit</label>
                <input
                  type="number"
                  min={1}
                  value={editMaxClicks}
                  onChange={(e) => setEditMaxClicks(e.target.value)}
                  placeholder="Unlimited"
                  className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingLink(null)}
                className={`rounded-xl border px-4 py-2 text-xs font-semibold ${btnSecondary}`}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
              >
                {savingEdit ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Floating Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-xl border border-emerald-500/30 bg-[#0B0F17] px-4 py-2.5 text-xs font-medium text-emerald-300 shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
