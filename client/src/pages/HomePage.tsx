import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  // Light-first enterprise default
  const [dark, setDark] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);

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

  function fillDemoLink() {
    setMode("single");
    setUrl("https://www.bbc.co.uk/news/technology");
    setTitle("Tech Campaign Hero");
    setCustomSlug("");
    setUtmSource("newsletter");
    setUtmMedium("email");
    setUtmCampaign("q1_launch");
    setShowAdvanced(true);
    setShowUtm(true);
    urlInputRef.current?.focus();
  }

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

  // Enterprise Light-First Tokens
  const shellBg = dark ? "bg-[#090D14] text-slate-100" : "bg-[#F8FAFC] text-slate-900";
  const sidebarBg = dark ? "bg-[#0D121B] border-slate-800" : "bg-white border-slate-200";
  const cardBg = dark
    ? "bg-[#111722] border-slate-800"
    : "bg-white border-slate-200/90 shadow-[0_1px_2px_rgba(15,23,42,0.04)]";
  const subCardBg = dark ? "bg-[#0B0F17] border-slate-800" : "bg-slate-50 border-slate-200/80";
  const inputCls = dark
    ? "bg-[#0B0F17] border-slate-700 text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:ring-emerald-500/20"
    : "bg-white border-slate-300 text-slate-900 placeholder-slate-400 focus:border-emerald-600 focus:ring-emerald-500/15";
  const muted = dark ? "text-slate-400" : "text-slate-500";
  const btnGhost = dark
    ? "border-slate-700 bg-slate-800/70 text-slate-200 hover:bg-slate-800"
    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 shadow-xs";

  const navItems: Array<{ id: "all" | "active" | "paused" | "expired"; label: string }> = [
    { id: "all", label: "All Links" },
    { id: "active", label: "Active" },
    { id: "paused", label: "Paused" },
    { id: "expired", label: "Expired" },
  ];

  return (
    <div className={`min-h-screen flex ${shellBg}`}>
      {/* Enterprise Left Sidebar */}
      <aside className={`hidden lg:flex w-64 shrink-0 flex-col border-r ${sidebarBg}`}>
        <div className="flex h-20 items-center justify-between px-5 border-b border-inherit">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950 ring-1 ring-inset ring-white/15 shadow-[0_4px_14px_-3px_rgba(16,185,129,0.4)] transition-all duration-200 hover:scale-[1.03] hover:ring-emerald-400/50">
              <svg className="h-5 w-5" viewBox="0 0 32 32" fill="none" aria-hidden="true">
                <defs>
                  <linearGradient id="veloMark" x1="4" y1="5" x2="28" y2="27" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#34D399" />
                    <stop offset="100%" stopColor="#22D3EE" />
                  </linearGradient>
                </defs>
                <path d="M5.5 7.5H10.6L16 20.6L21.4 7.5H26.5L18.4 25.5H13.6L5.5 7.5Z" fill="url(#veloMark)" />
                <path d="M12.2 7.5H15.2L16 9.6L16.8 7.5H19.8L16 16.2L12.2 7.5Z" fill="#090D14" fillOpacity="0.32" />
              </svg>
            </div>
            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-1.5">
                <span className="text-[15px] font-bold tracking-tight">Velo</span>
                <span className={`rounded-md px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-widest ring-1 ${dark ? "bg-emerald-500/10 text-emerald-300 ring-emerald-500/30" : "bg-emerald-50 text-emerald-700 ring-emerald-600/20"}`}>
                  Cloud
                </span>
              </div>
              <span className={`block truncate text-[11px] ${muted}`}>Link Infrastructure</span>
            </div>
          </div>
        </div>

        <div className="p-4">
          <button
            type="button"
            onClick={() => urlInputRef.current?.focus()}
            className="w-full rounded-xl velo-btn-primary px-4 py-2.5 text-xs"
          >
            + New Short Link
          </button>
        </div>

        <nav className="flex-1 space-y-1 px-3">
          <p className={`px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider ${muted}`}>
            Workspace
          </p>
          {navItems.map((item) => {
            const active = statusFilter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setStatusFilter(item.id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition ${
                  active
                    ? dark
                      ? "bg-emerald-500/15 text-emerald-400"
                      : "bg-emerald-50 text-emerald-700"
                    : `${muted} hover:bg-slate-100/70 dark:hover:bg-slate-800/50`
                }`}
              >
                <span>{item.label}</span>
                {item.id === "all" && (
                  <span className={`rounded-full px-2 py-0.5 text-[11px] ${subCardBg}`}>
                    {links.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Edge Cache Status Card */}
        <div className="p-4 border-t border-inherit space-y-3">
          <div className={`rounded-xl border p-3.5 ${subCardBg}`}>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                Edge LRU Cache
              </span>
              <span className="font-mono text-xs font-bold text-emerald-600">
                {cacheStats ? `${cacheStats.hitRate}%` : "0%"}
              </span>
            </div>
            <div className={`mt-2 h-1.5 w-full overflow-hidden rounded-full ${dark ? "bg-slate-800" : "bg-slate-200"}`}>
              <div
                className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                style={{ width: `${cacheStats?.hitRate ?? 0}%` }}
              />
            </div>
            <p className={`mt-1.5 font-mono text-[11px] ${muted}`}>
              {cacheStats ? `${cacheStats.size} / ${cacheStats.maxSize} cached` : "0 / 1000 cached"}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setDark((d) => !d)}
            className={`w-full rounded-lg border px-3 py-2 text-xs font-medium transition ${btnGhost}`}
          >
            {dark ? "Switch to Light Mode" : "Switch to Dark Mode"}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Utility Header */}
        <header className={`sticky top-0 z-20 flex h-20 items-center justify-between gap-6 border-b border-t-2 border-t-emerald-500 px-6 backdrop-blur-xl transition-colors ${dark ? "border-b-slate-800/90 bg-[#0B1018]/90" : "border-b-slate-200/90 bg-white/95 shadow-[0_1px_3px_rgba(15,23,42,0.04)]"}`}>
          {/* Left: Page Identity */}
          <div className="flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-2 lg:hidden">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-950 ring-1 ring-emerald-500/30">
                <svg className="h-4 w-4" viewBox="0 0 32 32" fill="none" aria-hidden="true">
                  <path d="M5.5 7.5H10.6L16 20.6L21.4 7.5H26.5L18.4 25.5H13.6L5.5 7.5Z" fill="#34D399" />
                </svg>
              </div>
              <span className="font-bold text-sm tracking-tight">Velo</span>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight">Branded Links</h1>
                <span className={`hidden xl:inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ${dark ? "bg-emerald-500/10 text-emerald-300 ring-emerald-500/25" : "bg-emerald-50 text-emerald-700 ring-emerald-600/20"}`}>
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  {cacheStats ? `${cacheStats.hitRate}% Cache Hit` : "LRU Active"}
                </span>
              </div>
              <p className={`hidden sm:block text-xs ${muted}`}>
                Manage short links, A/B splits, and real-time click analytics.
              </p>
            </div>
          </div>

          {/* Center: Wide Command Search Bar (eliminates dead space) */}
          <div className="hidden md:flex flex-1 justify-center max-w-xl">
            <div className="relative w-full flex items-center">
              <svg className={`pointer-events-none absolute left-3.5 h-4 w-4 ${muted}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35m1.85-5.15a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by alias, title, destination URL, or UTM campaign..."
                className={`w-full rounded-xl border pl-10 pr-16 py-2.5 text-sm outline-none transition-all focus:ring-2 ${inputCls}`}
              />
              <kbd className={`pointer-events-none absolute right-3 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-medium ${dark ? "border-slate-700 bg-slate-800 text-slate-400" : "border-slate-200 bg-slate-100 text-slate-500"}`}>
                Ctrl K
              </kbd>
            </div>
          </div>

          {/* Right: Enterprise Action Cluster */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              title={dark ? "Switch to Light Mode" : "Switch to Dark Mode"}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-all active:scale-95 ${btnGhost}`}
            >
              {dark ? (
                <svg className="h-4 w-4 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" />
                </svg>
              ) : (
                <svg className="h-4 w-4 text-slate-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
                </svg>
              )}
            </button>

            <button
              type="button"
              onClick={loadLinks}
              className={`shrink-0 whitespace-nowrap inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition-all active:scale-95 ${btnGhost}`}
            >
              <svg className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Refresh
            </button>

            <button
              type="button"
              onClick={() => urlInputRef.current?.focus()}
              className="shrink-0 whitespace-nowrap inline-flex h-9 items-center gap-1.5 rounded-xl velo-btn-primary px-4 text-xs"
            >
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
              </svg>
              New Link
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl space-y-6 p-6">
          {/* KPI Row */}
          <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className={`rounded-2xl border p-5 ${cardBg}`}>
              <p className={`text-xs font-medium ${muted}`}>Total Links</p>
              <p className="mt-2 text-3xl font-bold tracking-tight">{links.length}</p>
              <p className={`mt-1 text-xs ${muted}`}>Stored in workspace</p>
            </div>
            <div className={`rounded-2xl border p-5 ${cardBg}`}>
              <p className={`text-xs font-medium ${muted}`}>Active Links</p>
              <p className="mt-2 text-3xl font-bold tracking-tight text-emerald-600">{activeCount}</p>
              <p className={`mt-1 text-xs ${muted}`}>Currently redirecting</p>
            </div>
            <div className={`rounded-2xl border p-5 ${cardBg}`}>
              <p className={`text-xs font-medium ${muted}`}>Total Clicks</p>
              <p className={`mt-2 text-3xl font-bold tracking-tight ${dark ? "text-white" : "text-slate-900"}`}>{totalClicks}</p>
              <p className={`mt-1 text-xs ${muted}`}>Verified click events</p>
            </div>
            <div className={`rounded-2xl border p-5 ${cardBg}`}>
              <p className={`text-xs font-medium ${muted}`}>Cache Hit Rate</p>
              <p className="mt-2 text-3xl font-bold tracking-tight text-emerald-600">
                {cacheStats ? `${cacheStats.hitRate}%` : "0%"}
              </p>
              <p className={`mt-1 text-xs ${muted}`}>
                {cacheStats ? `${cacheStats.hits} hits / ${cacheStats.misses} misses` : "Sub-millisecond lookups"}
              </p>
            </div>
          </section>

          {/* Link Composer Card */}
          <section className={`rounded-2xl border p-6 ${cardBg}`}>
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h2 className="text-base font-bold">Create a new link</h2>
                <p className={`text-xs ${muted}`}>
                  Shorten a destination URL, run an A/B traffic split, or bulk import up to 50 links.
                </p>
              </div>
              <div className={`inline-flex rounded-xl border p-1 text-xs font-medium ${subCardBg}`}>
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
                        ? "bg-emerald-600 text-white shadow-xs"
                        : `${muted} hover:text-emerald-600`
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
                    <label className={`mb-1.5 block text-xs font-semibold ${muted}`}>
                      Destination URL {mode === "ab" ? "(Variant A)" : ""}
                    </label>
                    <input
                      ref={urlInputRef}
                      type="url"
                      required
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://example.com/your-long-campaign-url"
                      className={`w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none focus:ring-2 ${inputCls}`}
                    />
                  </div>
                  <div className="md:col-span-4">
                    <label className={`mb-1.5 block text-xs font-semibold ${muted}`}>
                      Custom Alias (Optional)
                    </label>
                    <div className={`flex items-center overflow-hidden rounded-xl border focus-within:ring-2 ${inputCls}`}>
                      <span className={`border-r px-3 py-2.5 font-mono text-xs ${dark ? "border-slate-700 text-slate-400" : "border-slate-200 bg-slate-50 text-slate-500"}`}>
                        /
                      </span>
                      <input
                        type="text"
                        value={customSlug}
                        onChange={(e) => setCustomSlug(e.target.value)}
                        placeholder="summer-launch"
                        className="w-full bg-transparent px-3 py-2.5 text-sm outline-none"
                      />
                    </div>
                  </div>
                  <div className="flex items-end md:col-span-2">
                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full rounded-xl velo-btn-primary px-4 py-2.5 text-sm"
                    >
                      {submitting ? "Creating..." : "Create Link"}
                    </button>
                  </div>
                </div>

                {mode === "ab" && (
                  <div className={`grid gap-4 rounded-xl border p-4 sm:grid-cols-3 ${dark ? "border-cyan-500/30 bg-cyan-950/20" : "border-cyan-200 bg-cyan-50/70"}`}>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-cyan-700 dark:text-cyan-400">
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
                      <label className="block text-xs font-semibold text-cyan-700 dark:text-cyan-400">
                        Traffic Split: {abSplitPercent}% A / {100 - abSplitPercent}% B
                      </label>
                      <input
                        type="range"
                        min={10}
                        max={90}
                        step={5}
                        value={abSplitPercent}
                        onChange={(e) => setAbSplitPercent(Number(e.target.value))}
                        className="mt-3 w-full accent-emerald-600"
                      />
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAdvanced((v) => !v)}
                    className={`shrink-0 whitespace-nowrap rounded-lg border px-3.5 py-1.5 text-xs font-medium transition ${btnGhost}`}
                  >
                    {showAdvanced ? "Hide Link Settings" : "+ Title, Expiration & Click Limit"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowUtm((v) => !v)}
                    className={`shrink-0 whitespace-nowrap rounded-lg border px-3.5 py-1.5 text-xs font-medium transition ${btnGhost}`}
                  >
                    {showUtm ? "Hide UTM Builder" : "+ Campaign Parameters (UTM)"}
                  </button>
                </div>

                {showAdvanced && (
                  <div className={`grid gap-3 rounded-xl border p-4 sm:grid-cols-3 ${subCardBg}`}>
                    <div>
                      <label className={`block text-xs font-medium ${muted}`}>Link Title</label>
                      <input
                        type="text"
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="e.g. Spring Launch Banner"
                        className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`}
                      />
                    </div>
                    <div>
                      <label className={`block text-xs font-medium ${muted}`}>Expiration Date</label>
                      <input
                        type="datetime-local"
                        value={expiresAt}
                        onChange={(e) => setExpiresAt(e.target.value)}
                        className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`}
                      />
                    </div>
                    <div>
                      <label className={`block text-xs font-medium ${muted}`}>Click Limit</label>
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
                  <div className={`space-y-3 rounded-xl border p-4 ${subCardBg}`}>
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
                  className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  {submitting ? "Importing Links..." : "Shorten Batch (Up to 50)"}
                </button>
              </form>
            )}

            {formError && (
              <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
                {formError}
              </div>
            )}

            {latestLink && (
              <div className={`mt-5 flex flex-col items-start justify-between gap-4 rounded-xl border p-4 sm:flex-row sm:items-center ${dark ? "border-emerald-500/35 bg-emerald-950/20" : "border-emerald-200 bg-emerald-50/70"}`}>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-600">
                    Short Link Ready
                  </p>
                  <a
                    href={latestLink.shortUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="block truncate font-mono text-lg font-bold text-emerald-700 dark:text-emerald-400 hover:underline"
                  >
                    {latestLink.shortUrl}
                  </a>
                  <p className={`truncate text-xs ${muted}`}>{latestLink.destinationUrl}</p>
                  <div className="flex flex-wrap gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => handleCopy(latestLink.shortUrl, latestLink.slug)}
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      {copiedSlug === latestLink.slug ? "Copied!" : "Copy Short Link"}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRunTrace(latestLink.slug)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${btnGhost}`}
                    >
                      Check Health &amp; Speed
                    </button>
                    <a
                      href={latestLink.shortUrl}
                      target="_blank"
                      rel="noreferrer"
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${btnGhost}`}
                    >
                      Test Redirect
                    </a>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setQrLink(latestLink)}
                  className="shrink-0 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xs transition hover:scale-105"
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

          {/* Links Directory */}
          <section className={`rounded-2xl border p-6 ${cardBg}`}>
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="mr-1 text-base font-bold">Your Links</h2>
                {navItems.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition lg:hidden ${
                      statusFilter === tab.id
                        ? "bg-emerald-600 text-white"
                        : `${subCardBg} border ${muted}`
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as "newest" | "clicks")}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium outline-none ${inputCls}`}
                >
                  <option value="newest">Sort: Newest</option>
                  <option value="clicks">Sort: Most Clicked</option>
                </select>
              </div>
            </div>

            {loadError && (
              <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                {loadError}
              </div>
            )}

            {loadingLinks ? (
              <p className={`py-12 text-center text-sm ${muted}`}>Loading links...</p>
            ) : visibleLinks.length === 0 ? (
              <div className={`mt-5 rounded-2xl border border-dashed py-12 px-4 text-center ${dark ? "border-slate-800" : "border-slate-300 bg-slate-50/50"}`}>
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600">
                  <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                  </svg>
                </div>
                <h3 className="mt-3 text-sm font-bold">Create your first branded link</h3>
                <p className={`mx-auto mt-1 max-w-sm text-xs ${muted}`}>
                  Paste any URL in the composer above to generate a cached short link with QR code and click analytics.
                </p>
                <button
                  type="button"
                  onClick={fillDemoLink}
                  className="mt-4 rounded-xl border border-emerald-600/30 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                >
                  Load Example Campaign Link
                </button>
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
                          ? "border-slate-800 bg-[#0D121B] hover:border-emerald-500/40"
                          : "border-slate-200 bg-white hover:border-emerald-300 hover:shadow-sm"
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-3.5">
                        <div className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${subCardBg}`}>
                          {favicon ? (
                            <img src={favicon} alt="" className="h-5 w-5 rounded-sm" />
                          ) : (
                            <span className="text-xs font-bold uppercase text-emerald-600">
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
                              className="font-mono text-sm font-bold text-emerald-600 dark:text-emerald-400 hover:underline"
                            >
                              /{item.slug}
                            </a>
                            <button
                              type="button"
                              onClick={() => handleCopy(item.shortUrl, item.slug)}
                              className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${btnGhost}`}
                            >
                              {copiedSlug === item.slug ? "Copied" : "Copy"}
                            </button>

                            {item.isExpired ? (
                              <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                                {item.isClickLimitReached ? "Limit Reached" : "Expired"}
                              </span>
                            ) : !item.isActive ? (
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                                Paused
                              </span>
                            ) : (
                              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                                Active
                              </span>
                            )}

                            {item.abDestinationUrl && (
                              <span className="rounded-full bg-cyan-100 px-2 py-0.5 text-[11px] font-semibold text-cyan-800">
                                A/B {item.abSplitPercent}/{100 - item.abSplitPercent}
                              </span>
                            )}
                            {item.utm.utmCampaign && (
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                                utm:{item.utm.utmCampaign}
                              </span>
                            )}
                          </div>

                          <p className={`mt-1 truncate text-xs ${muted}`} title={item.destinationUrl}>
                            {item.title ? (
                              <strong className={dark ? "text-slate-200" : "text-slate-800"}>
                                {item.title} |{" "}
                              </strong>
                            ) : null}
                            {item.destinationUrl}
                          </p>

                          <div className={`mt-1.5 flex flex-wrap items-center gap-3 text-[11px] ${muted}`}>
                            <span>Created {formatRelativeDate(item.createdAt)}</span>
                            {item.expiresAt && (
                              <span>Expires {new Date(item.expiresAt).toLocaleDateString()}</span>
                            )}
                            {capPct !== null && (
                              <div className="flex items-center gap-1.5">
                                <span>Limit: {item.clicks}/{item.maxClicks}</span>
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

                      <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                        <button
                          type="button"
                          onClick={() => handleOpenAnalytics(item.slug)}
                          className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                        >
                          <span>{item.clicks}</span>
                          <span className="font-normal">clicks</span>
                        </button>

                        <button
                          type="button"
                          disabled={tracingSlug === item.slug}
                          onClick={() => handleRunTrace(item.slug)}
                          className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${btnGhost}`}
                        >
                          {tracingSlug === item.slug ? "..." : "Health"}
                        </button>

                        <button
                          type="button"
                          onClick={() => setQrLink(item)}
                          className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${btnGhost}`}
                        >
                          QR
                        </button>

                        <button
                          type="button"
                          onClick={() => openEditModal(item)}
                          className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${btnGhost}`}
                        >
                          Edit
                        </button>

                        <button
                          type="button"
                          disabled={busySlug === item.slug}
                          onClick={() => handleToggleActive(item)}
                          className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100"
                        >
                          {item.isActive ? "Pause" : "Resume"}
                        </button>

                        <button
                          type="button"
                          disabled={busySlug === item.slug}
                          onClick={() => handleDelete(item.slug)}
                          className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100"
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
      </div>

      {/* Link Health & Redirect Speed Inspector Modal */}
      {traceData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className={`w-full max-w-lg rounded-2xl border p-6 shadow-2xl ${cardBg}`}>
            <div className="flex items-center justify-between border-b border-inherit pb-3">
              <div>
                <h3 className="text-base font-bold">Link Health &amp; Redirect Inspector</h3>
                <p className={`font-mono text-xs ${muted}`}>/{traceData.slug}</p>
              </div>
              <button type="button" onClick={() => setTraceData(null)} className={`rounded-lg border px-2.5 py-1 text-xs ${btnGhost}`}>
                Close
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className={`rounded-xl border p-3.5 ${subCardBg}`}>
                <p className={`text-[11px] uppercase ${muted}`}>Cache Status</p>
                <p className={`mt-1 font-mono text-lg font-bold ${traceData.cacheStatus === "HIT" ? "text-emerald-600" : "text-amber-600"}`}>
                  {traceData.cacheStatus}
                </p>
              </div>
              <div className={`rounded-xl border p-3.5 ${subCardBg}`}>
                <p className={`text-[11px] uppercase ${muted}`}>Lookup Latency</p>
                <p className="mt-1 font-mono text-lg font-bold text-slate-900 dark:text-white">{traceData.lookupMs} ms</p>
              </div>
              <div className={`rounded-xl border p-3.5 ${subCardBg}`}>
                <p className={`text-[11px] uppercase ${muted}`}>Destination Status</p>
                <p className={`mt-1 text-sm font-bold ${traceData.destinationHealth.reachable ? "text-emerald-600" : "text-red-600"}`}>
                  {traceData.destinationHealth.reachable
                    ? `HTTP ${traceData.destinationHealth.httpStatus} (${traceData.destinationHealth.latencyMs}ms)`
                    : `Unreachable (${traceData.destinationHealth.httpStatus ?? "Timeout"})`}
                </p>
              </div>
              <div className={`rounded-xl border p-3.5 ${subCardBg}`}>
                <p className={`text-[11px] uppercase ${muted}`}>Routing State</p>
                <p className="mt-1 text-sm font-bold">
                  {traceData.status.toUpperCase()} (Variant {traceData.selectedVariant})
                </p>
              </div>
            </div>

            <div className={`mt-3 rounded-xl border p-3 text-xs ${subCardBg}`}>
              <p className={`text-[11px] uppercase ${muted}`}>Resolved Destination</p>
              <p className="mt-1 break-all font-mono">{traceData.resolvedDestination}</p>
              {traceData.requestId && (
                <p className={`mt-2 font-mono text-[10px] ${muted}`}>Request ID: {traceData.requestId}</p>
              )}
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={tracingSlug === traceData.slug}
                onClick={() => handleRunTrace(traceData.slug)}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                {tracingSlug === traceData.slug ? "Checking..." : "Re-run Check"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Click Analytics Modal + CSV Export */}
      {(loadingAnalytics || analyticsData) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className={`max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border p-6 shadow-2xl ${cardBg}`}>
            <div className="flex items-center justify-between border-b border-inherit pb-3">
              <div>
                <h3 className="text-base font-bold">
                  Click Analytics {analyticsData ? `/${analyticsData.link.slug}` : ""}
                </h3>
                {analyticsData?.link.title && <p className={`text-xs ${muted}`}>{analyticsData.link.title}</p>}
              </div>
              <div className="flex items-center gap-2">
                {analyticsData && (
                  <button
                    type="button"
                    onClick={() => handleExportCsv(analyticsData)}
                    className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    Export CSV
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => { setAnalyticsData(null); setLoadingAnalytics(false); }}
                  className={`rounded-lg border px-2.5 py-1 text-xs ${btnGhost}`}
                >
                  Close
                </button>
              </div>
            </div>

            {loadingAnalytics ? (
              <p className={`py-10 text-center text-sm ${muted}`}>Loading analytics...</p>
            ) : analyticsData ? (
              <div className="mt-4 space-y-5">
                <div className="grid grid-cols-2 gap-4">
                  <div className={`rounded-xl border p-4 ${subCardBg}`}>
                    <p className={`text-xs ${muted}`}>Total Clicks</p>
                    <p className="mt-1 text-2xl font-bold">{analyticsData.totalClicks}</p>
                  </div>
                  <div className={`rounded-xl border p-4 ${subCardBg}`}>
                    <p className={`text-xs ${muted}`}>Unique Visitors</p>
                    <p className="mt-1 text-2xl font-bold text-emerald-600">{analyticsData.uniqueVisitors}</p>
                  </div>
                </div>

                {analyticsData.link.abDestinationUrl && (
                  <div className={`rounded-xl border p-4 ${dark ? "border-cyan-500/30 bg-cyan-950/20" : "border-cyan-200 bg-cyan-50"}`}>
                    <h4 className="text-xs font-semibold uppercase text-cyan-700 dark:text-cyan-400">
                      A/B Traffic Split ({analyticsData.link.abSplitPercent}% A / {100 - analyticsData.link.abSplitPercent}% B)
                    </h4>
                    <div className="mt-2 grid grid-cols-2 gap-3">
                      {["A", "B"].map((v) => {
                        const hit = analyticsData.variants.find((x) => x.label === v)?.count ?? 0;
                        return (
                          <div key={v} className={`rounded-lg border p-3 ${cardBg}`}>
                            <p className={`text-xs ${muted}`}>Variant {v}</p>
                            <p className="text-xl font-bold text-emerald-600">{hit} clicks</p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div>
                  <h4 className={`text-xs font-semibold uppercase ${muted}`}>7-Day Click Activity</h4>
                  {analyticsData.dailyClicks.length === 0 ? (
                    <p className={`mt-2 text-xs ${muted}`}>No clicks recorded in the last 7 days.</p>
                  ) : (
                    <div className="mt-2 space-y-2">
                      {analyticsData.dailyClicks.map((d) => (
                        <div key={d.date} className="flex items-center gap-3 text-xs">
                          <span className={`w-24 font-mono ${muted}`}>{d.date}</span>
                          <div className={`h-2.5 flex-1 rounded-full ${dark ? "bg-slate-800" : "bg-slate-200"}`}>
                            <div
                              className="h-2.5 rounded-full bg-emerald-500"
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
                    <div key={section.title} className={`rounded-xl border p-3.5 ${subCardBg}`}>
                      <h4 className={`text-xs font-semibold uppercase ${muted}`}>{section.title}</h4>
                      {section.rows.length === 0 ? (
                        <p className={`mt-2 text-xs ${muted}`}>No data yet</p>
                      ) : (
                        <ul className="mt-2 space-y-1.5 text-xs">
                          {section.rows.map((r) => (
                            <li key={r.label} className="flex justify-between gap-2">
                              <span className="truncate">{r.label}</span>
                              <span className="font-semibold text-emerald-600">{r.count}</span>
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className={`w-full max-w-sm rounded-2xl border p-6 text-center shadow-2xl ${cardBg}`}>
            <h3 className="text-base font-bold">QR Code for /{qrLink.slug}</h3>
            <p className={`mt-1 truncate font-mono text-xs ${muted}`}>{qrLink.shortUrl}</p>
            <div className="mx-auto my-5 inline-block rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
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
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Download PNG
              </a>
              <button type="button" onClick={() => setQrLink(null)} className={`rounded-xl border px-4 py-2 text-xs font-semibold ${btnGhost}`}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Link Modal */}
      {editingLink && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <form onSubmit={handleSaveEdit} className={`w-full max-w-md space-y-4 rounded-2xl border p-6 shadow-2xl ${cardBg}`}>
            <h3 className="text-base font-bold">Edit /{editingLink.slug}</h3>
            <div>
              <label className={`block text-xs font-medium ${muted}`}>Link Title</label>
              <input type="text" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`} />
            </div>
            <div>
              <label className={`block text-xs font-medium ${muted}`}>Destination URL</label>
              <input type="url" required value={editUrl} onChange={(e) => setEditUrl(e.target.value)} className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={`block text-xs font-medium ${muted}`}>Expiration Date</label>
                <input type="datetime-local" value={editExpiresAt} onChange={(e) => setEditExpiresAt(e.target.value)} className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`} />
              </div>
              <div>
                <label className={`block text-xs font-medium ${muted}`}>Click Limit</label>
                <input type="number" min={1} value={editMaxClicks} onChange={(e) => setEditMaxClicks(e.target.value)} placeholder="Unlimited" className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`} />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingLink(null)} className={`rounded-xl border px-4 py-2 text-xs font-semibold ${btnGhost}`}>
                Cancel
              </button>
              <button type="submit" disabled={savingEdit} className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60">
                {savingEdit ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Floating Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}





