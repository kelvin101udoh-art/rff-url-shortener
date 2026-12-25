import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  bulkCreateShortUrls,
  CacheStats,
  createShortUrl,
  deleteShortUrl,
  fetchLinkAnalytics,
  fetchUrls,
  fetchWorkspaceAnalytics,
  WorkspaceAnalytics,
  LinkAnalytics,
  ShortUrlRecord,
  TraceResult,
  testLinkWebhook,
  traceShortUrl,
  updateShortUrl,
} from "../api";

function toSafeUrl(value: string): URL | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    return new URL(candidate);
  } catch {
    return null;
  }
}
function isValidHttpUrl(value: string): boolean {
  const parsed = toSafeUrl(value);
  if (!parsed) return false;
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  const parts = parsed.hostname.split(".").filter(Boolean);
  return parts.length >= 2 && parts[parts.length - 1].length >= 2;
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
  const parsed = toSafeUrl(rawUrl);
  if (!parsed) return null;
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
  const [dark, setDark] = useState(false);
  const [activeView, setActiveView] = useState<"create" | "links" | "analytics">("create");
  const [showWebhooksModal, setShowWebhooksModal] = useState(false);
  const [createdLinkModal, setCreatedLinkModal] = useState<ShortUrlRecord | null>(null);
  const [workspaceAnalytics, setWorkspaceAnalytics] = useState<WorkspaceAnalytics | null>(null);
  const [loadingWorkspaceAnalytics, setLoadingWorkspaceAnalytics] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Composer state
  const [mode, setMode] = useState<"single" | "ab" | "bulk">("single");
  const [url, setUrl] = useState("");
  const [customSlug, setCustomSlug] = useState("");
  const [title, setTitle] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [maxClicks, setMaxClicks] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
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
  const [bulkCreatedModal, setBulkCreatedModal] = useState<ShortUrlRecord[] | null>(null);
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

  const loadWorkspaceAnalytics = useCallback(async () => {
    setLoadingWorkspaceAnalytics(true);
    try {
      const { data } = await fetchWorkspaceAnalytics();
      setWorkspaceAnalytics(data);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to load workspace analytics.");
    } finally {
      setLoadingWorkspaceAnalytics(false);
    }
  }, []);

  useEffect(() => {
    loadLinks();
  }, [loadLinks]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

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
      setFormError("Please enter a valid destination URL or domain (e.g., school.com or https://school.com).");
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
        url: /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`,
        abUrl: mode === "ab" && abUrl.trim() ? (/^https?:\/\//i.test(abUrl.trim()) ? abUrl.trim() : `https://${abUrl.trim()}`) : undefined,
        abSplitPercent: mode === "ab" ? abSplitPercent : undefined,
        maxClicks: maxClicks.trim() ? Number(maxClicks) : undefined,
        webhookUrl: webhookUrl.trim() || undefined,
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
      setCreatedLinkModal(data);
      setUrl("");
      setAbUrl("");
      setAbSplitPercent(50);
      setMaxClicks("");
      setWebhookUrl("");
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
      .filter(Boolean).map((u) => (/^https?:\/\//i.test(u) ? u : `https://${u}`));
    if (urls.length === 0) {
      setFormError("Paste at least one destination URL (one per line).");
      return;
    }
    setSubmitting(true);
    try {
      const res = await bulkCreateShortUrls(urls);
      setBulkInput("");
      const rawRes = res as unknown as {
        created?: ShortUrlRecord[];
        data?: ShortUrlRecord[];
        links?: ShortUrlRecord[];
        results?: Array<ShortUrlRecord | { data?: ShortUrlRecord; link?: ShortUrlRecord; success?: boolean }>;
      };
      const extracted: ShortUrlRecord[] = Array.isArray(rawRes.created)
        ? rawRes.created
        : Array.isArray(rawRes.data)
          ? rawRes.data
          : Array.isArray(rawRes.links)
            ? rawRes.links
            : Array.isArray(rawRes.results)
              ? rawRes.results
                  .map((r) => ("slug" in r ? r : r.data ?? r.link))
                  .filter((item): item is ShortUrlRecord => Boolean(item && item.slug))
              : [];
      if (extracted.length > 0) {
        setBulkCreatedModal(extracted);
      }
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

  function handleExportAllCsv() {
    const rows = [
      ["Slug", "Short URL", "Title", "Destination URL", "Clicks", "Status", "A/B Split", "Webhook URL", "Created At"],
      ...links.map((item) => [
        item.slug,
        item.shortUrl,
        item.title || "",
        item.destinationUrl,
        String(item.clicks),
        item.isExpired ? "Expired" : item.isActive ? "Active" : "Paused",
        item.abDestinationUrl ? `${item.abSplitPercent}/${100 - item.abSplitPercent}` : "None",
        item.webhookUrl || "",
        item.createdAt,
      ]),
    ];
    const csv = rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const dlUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = dlUrl;
    a.download = "velo-workspace-links.csv";
    a.click();
    URL.revokeObjectURL(dlUrl);
    showToast(`Exported ${links.length} links to CSV`);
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

  // Disciplined 90/8/2 Enterprise Color System (Neutral Zinc + Deep Ink + Emerald Accent)
  const shellBg = dark ? "velo-canvas-dark text-zinc-100" : "velo-canvas-light text-zinc-950";
  const sidebarBg = dark ? "bg-[#0B0F17] border-zinc-800/90" : "bg-[#F4F6F9] border-zinc-200/90";
  const headerBg = dark ? "velo-canvas-dark/90 border-zinc-800/90" : "bg-white/90 border-zinc-200/90";
  const cardBg = dark ? "velo-card-dark" : "velo-card-light";
  const subCardBg = dark ? "bg-zinc-900/70 border-zinc-800" : "velo-canvas-light border-zinc-200/80";
  const inputCls = dark
    ? "bg-zinc-950 border-zinc-800 text-zinc-100 placeholder-zinc-500 focus:border-zinc-600 focus:ring-zinc-700/40"
    : "bg-white border-zinc-200 text-zinc-900 placeholder-zinc-400 focus:border-zinc-400 focus:ring-zinc-900/10";
  const muted = dark ? "text-zinc-400" : "text-zinc-500";
  const primaryBtn = "velo-btn-primary";
  const btnGhost = dark
    ? "border-zinc-800 bg-zinc-900 text-zinc-200 hover:border-zinc-700 hover:bg-zinc-800 active:scale-[0.98]"
    : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 hover:velo-canvas-light active:scale-[0.98]";

  const sidebarContent = (
    <>
            {/* Minimal Sidebar Header + Close Button */}
      <div className={`flex h-16 items-center justify-between px-5 border-b ${dark ? "border-zinc-800/90" : "border-zinc-200/80"}`}>
        <span className={`text-xs font-bold uppercase tracking-wider ${muted}`}>Navigation</span>
        <button
          type="button"
          onClick={() => {
            setSidebarOpen(false);
            setMobileMenuOpen(false);
          }}
          className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition ${btnGhost}`}
          aria-label="Close sidebar"
          title="Close sidebar"
        >
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Grouped Enterprise Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-5 space-y-6">
        {/* Group 1: Links */}
        <div>
          <div className="flex items-center gap-2 px-3 pb-2">
            <svg className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
            </svg>
            <span className={`text-[11px] font-bold uppercase tracking-wider ${dark ? "text-zinc-300" : "text-zinc-700"}`}>
              Links
            </span>
          </div>
          <div className="space-y-1 pl-2">
            {[
              { id: "all" as const, label: "All Links", count: links.length },
              { id: "active" as const, label: "Active", count: activeCount },
              { id: "paused" as const, label: "Paused", count: links.filter((l) => !l.isActive && !l.isExpired).length },
              { id: "expired" as const, label: "Expired", count: links.filter((l) => l.isExpired).length },
            ].map((item) => {
              const active = statusFilter === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setStatusFilter(item.id);
                    setActiveView("links");
                    setMobileMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-[13px] transition-all ${
                    active
                      ? dark
                        ? "bg-emerald-500/15 text-emerald-300 font-bold ring-1 ring-emerald-500/30"
                        : "bg-white text-zinc-950 font-bold shadow-sm ring-1 ring-zinc-200/90"
                      : dark
                      ? "text-zinc-400 font-medium hover:bg-zinc-800/60 hover:text-zinc-100"
                      : "text-zinc-600 font-medium hover:bg-white/75 hover:text-zinc-950"
                  }`}
                >
                  <span>{item.label}</span>
                  <span className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${active ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300" : dark ? "bg-zinc-900 text-zinc-400" : "bg-zinc-200/60 text-zinc-600"}`}>
                    {item.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Group 2: Analytics & Events */}
        <div>
          <div className="flex items-center gap-2 px-3 pb-2">
            <svg className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
            </svg>
            <span className={`text-[11px] font-bold uppercase tracking-wider ${dark ? "text-zinc-300" : "text-zinc-700"}`}>
              Analytics &amp; Events
            </span>
          </div>
          <div className="space-y-1 pl-2">
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setActiveView("analytics");
                loadWorkspaceAnalytics();
              }}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-[13px] transition-all ${
                activeView === "analytics"
                  ? dark
                    ? "bg-emerald-500/15 text-emerald-300 font-bold ring-1 ring-emerald-500/30"
                    : "bg-white text-zinc-950 font-bold shadow-sm ring-1 ring-zinc-200/90"
                  : dark
                  ? "text-zinc-400 font-medium hover:bg-zinc-800/60 hover:text-zinc-100"
                  : "text-zinc-600 font-medium hover:bg-white/75 hover:text-zinc-950"
              }`}
            >
              <span>Click Analytics</span>
              <span className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${dark ? "bg-zinc-900 text-zinc-400" : "bg-zinc-200/60 text-zinc-600"}`}>
                {totalClicks}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("single");
                setShowAdvanced(true);
                setMobileMenuOpen(false);
                setShowWebhooksModal(true);
              }}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-[13px] font-medium transition-all ${dark ? "text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-100" : "text-zinc-600 hover:bg-white/75 hover:text-zinc-950"}`}
            >
              <span>Webhooks (HMAC)</span>
              <span className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${dark ? "bg-emerald-500/15 text-emerald-300" : "bg-emerald-50 text-emerald-700"}`}>
                {links.filter((l) => Boolean(l.webhookUrl)).length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                handleExportAllCsv();
                setMobileMenuOpen(false);
              }}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-[13px] font-medium transition-all ${dark ? "text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-100" : "text-zinc-600 hover:bg-white/75 hover:text-zinc-950"}`}
            >
              <span>Export All CSV</span>
              <span className={`text-[10px] font-semibold uppercase ${muted}`}>CSV</span>
            </button>
          </div>
        </div>

        {/* Group 3: Platform Routing */}
        <div>
          <div className="flex items-center gap-2 px-3 pb-2">
            <svg className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
            <span className={`text-[11px] font-bold uppercase tracking-wider ${dark ? "text-zinc-300" : "text-zinc-700"}`}>
              Platform
            </span>
          </div>
          <div className="space-y-1 pl-2">
            {[
              { id: "single" as const, label: "Short Link Composer" },
              { id: "ab" as const, label: "A/B Traffic Split" },
              { id: "bulk" as const, label: "Bulk Import (50)" },
            ].map((tool) => {
              const selected = mode === tool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => {
                    setMode(tool.id);
                    setActiveView("create");
                    setFormError(null);
                    setMobileMenuOpen(false);
                    setTimeout(() => urlInputRef.current?.focus(), 50);
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-[13px] transition-all ${
                    selected
                      ? dark
                        ? "bg-zinc-800/80 text-white font-semibold"
                        : "bg-white text-zinc-950 font-semibold shadow-sm ring-1 ring-zinc-200/80"
                      : dark
                      ? "text-zinc-400 font-medium hover:bg-zinc-800/60 hover:text-zinc-100"
                      : "text-zinc-600 font-medium hover:bg-white/75 hover:text-zinc-950"
                  }`}
                >
                  <span>{tool.label}</span>
                  {selected && <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />}
                </button>
              );
            })}
          </div>
        </div>
      </nav>

      {/* Edge Cache Telemetry Footer Card */}
      <div className={`p-4 border-t ${dark ? "border-zinc-800/90" : "border-zinc-200/80"}`}>
        <div className={`rounded-xl border p-3.5 shadow-sm ${dark ? "bg-zinc-900/90 border-zinc-800" : "bg-white border-zinc-200/90"}`}>
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-bold tracking-tight">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
              Edge LRU Cache
            </span>
            <span className="font-mono text-xs font-bold text-emerald-600 dark:text-emerald-400">
              {cacheStats ? `${cacheStats.hitRate}%` : "0%"}
            </span>
          </div>
          <div className={`mt-2.5 h-1.5 w-full overflow-hidden rounded-full ${dark ? "bg-zinc-800" : "bg-zinc-100"}`}>
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-cyan-500 transition-all duration-500"
              style={{ width: `${Math.max(4, cacheStats?.hitRate ?? 0)}%` }}
            />
          </div>
          <div className={`mt-2 flex items-center justify-between font-mono text-[11px] ${muted}`}>
            <span>{cacheStats ? `${cacheStats.size} / ${cacheStats.maxSize} keys` : "0 / 1000 keys"}</span>
            <span>O(1)</span>
          </div>
        </div>
      </div>
    </>
  );

  return (
    <div className={`min-h-screen flex ${shellBg}`}>
      {/* Desktop Collapsible Sidebar */}
      {sidebarOpen && (
        <aside className={`hidden lg:flex w-64 shrink-0 flex-col border-r ${sidebarBg}`}>
          {sidebarContent}
        </aside>
      )}

      {/* Mobile Slide-Over Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-zinc-950/40 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className={`relative z-50 flex w-64 flex-col border-r shadow-2xl ${sidebarBg}`}>
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean Enterprise Top Header */}
        <header className={`sticky top-0 z-20 flex h-20 items-center justify-between gap-6 border-b px-6 backdrop-blur-xl transition-colors ${headerBg}`}>
          <div className="flex items-center gap-3.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (window.innerWidth < 1024) {
                  setMobileMenuOpen((v) => !v);
                } else {
                  setSidebarOpen((v) => !v);
                }
              }}
              title="Toggle Sidebar"
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-all hover:border-emerald-500/40 ${btnGhost}`}
            >
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>

            <div className="flex items-center gap-3">
              {!sidebarOpen && (
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-zinc-950 via-zinc-900 to-emerald-950 ring-1 ring-inset ring-white/15 shadow-sm">
                  <svg className="h-5 w-5" viewBox="0 0 32 32" fill="none" aria-hidden="true">
                    <defs>
                      <linearGradient id="veloHdrMark" x1="4" y1="5" x2="28" y2="27" gradientUnits="userSpaceOnUse">
                        <stop offset="0%" stopColor="#34D399" />
                        <stop offset="100%" stopColor="#22D3EE" />
                      </linearGradient>
                    </defs>
                    <path d="M5.5 7.5H10.6L16 20.6L21.4 7.5H26.5L18.4 25.5H13.6L5.5 7.5Z" fill="url(#veloHdrMark)" />
                  </svg>
                </div>
              )}
              <div className="leading-tight">
                <h1 className="text-lg font-extrabold tracking-tight">Velo</h1>
                <p className={`hidden sm:block text-xs ${muted}`}>
                  Manage short links, A/B splits, and real-time click analytics.
                </p>
              </div>
            </div>
          </div>

          <div className="hidden md:flex flex-1 justify-center max-w-xl">
            <div className="relative w-full flex items-center">
              <svg className={`pointer-events-none absolute left-3.5 h-4 w-4 ${muted}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35m1.85-5.15a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                ref={searchInputRef}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search alias, title, destination URL, or UTM campaign..."
                className={`w-full rounded-xl border pl-10 pr-16 py-2.5 text-sm outline-none transition-all focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 ${inputCls}`}
              />
              <kbd className={`pointer-events-none absolute right-3 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-medium ${dark ? "border-zinc-800 bg-zinc-900 text-zinc-400" : "border-zinc-200 bg-zinc-100 text-zinc-500"}`}>
                Ctrl K
              </kbd>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              title={dark ? "Switch to Light Mode" : "Switch to Dark Mode"}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-all hover:border-emerald-500/40 ${btnGhost}`}
            >
              {dark ? (
                <svg className="h-4 w-4 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" />
                </svg>
              ) : (
                <svg className="h-4 w-4 text-zinc-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
                </svg>
              )}
            </button>

            <button
              type="button"
              onClick={loadLinks}
              className={`shrink-0 whitespace-nowrap inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition-all hover:border-emerald-500/40 ${btnGhost}`}
            >
              <svg className="h-3.5 w-3.5 text-emerald-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Refresh
            </button>

            <button
              type="button"
              onClick={() => { setActiveView("create"); setTimeout(() => urlInputRef.current?.focus(), 50); }}
              className={`shrink-0 whitespace-nowrap inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-xs ${primaryBtn}`}
            >
              + New Link
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl space-y-6 p-6">
          {activeView === "analytics" ? (
            <div className="space-y-6">
              <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                <div>
                  <h2 className="text-lg font-extrabold tracking-tight">Workspace Analytics</h2>
                  <p className={`text-xs ${muted}`}>
                    Real-time PostgreSQL click aggregations, audience telemetry, and top-performing links.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveView("links")}
                    className={`rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${btnGhost}`}
                  >
                    &larr; Back to Links
                  </button>
                  <button
                    type="button"
                    onClick={handleExportAllCsv}
                    className={`rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${btnGhost}`}
                  >
                    Export CSV
                  </button>
                  <button
                    type="button"
                    onClick={loadWorkspaceAnalytics}
                    className={`rounded-xl px-4 py-2 text-xs ${primaryBtn}`}
                  >
                    {loadingWorkspaceAnalytics ? "Refreshing..." : "Refresh Data"}
                  </button>
                </div>
              </div>

              {loadingWorkspaceAnalytics && !workspaceAnalytics ? (
                <div className={`rounded-xl p-12 text-center text-sm ${cardBg} ${muted}`}>
                  Aggregating workspace telemetry...
                </div>
              ) : workspaceAnalytics ? (
                <>
                  <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <div className={`rounded-xl border-t-4 border-t-indigo-500 p-5 ${cardBg}`}>
                      <p className={`text-xs font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-400`}>Total Clicks</p>
                      <p className="mt-2 text-2xl font-bold tracking-tight">{workspaceAnalytics.totalClicks}</p>
                      <p className={`mt-1 text-xs ${muted}`}>Across all workspace links</p>
                    </div>
                    <div className={`rounded-xl border-t-4 border-t-emerald-500 p-5 ${cardBg}`}>
                      <p className={`text-xs font-semibold uppercase tracking-wide text-emerald-600 dark:text-emerald-400`}>Unique Visitors</p>
                      <p className="mt-2 text-2xl font-bold tracking-tight text-emerald-600">{workspaceAnalytics.uniqueVisitors}</p>
                      <p className={`mt-1 text-xs ${muted}`}>SHA-256 anonymized IPs</p>
                    </div>
                    <div className={`rounded-xl border-t-4 border-t-sky-500 p-5 ${cardBg}`}>
                      <p className={`text-xs font-semibold uppercase tracking-wide text-sky-600 dark:text-sky-400`}>Total Links</p>
                      <p className="mt-2 text-2xl font-bold tracking-tight">{workspaceAnalytics.totalLinks}</p>
                      <p className={`mt-1 text-xs ${muted}`}>{activeCount} currently active</p>
                    </div>
                    <div className={`rounded-xl border-t-4 border-t-amber-500 p-5 ${cardBg}`}>
                      <p className={`text-xs font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400`}>Edge Cache Hit Rate</p>
                      <p className="mt-2 text-2xl font-bold tracking-tight text-emerald-600">{workspaceAnalytics.cache.hitRate}%</p>
                      <p className={`mt-1 text-xs ${muted}`}>{workspaceAnalytics.cache.hits} hits / {workspaceAnalytics.cache.misses} misses</p>
                    </div>
                  </section>

                  <section className={`rounded-xl p-6 ${cardBg}`}>
                    <h3 className="text-sm font-bold">7-Day Click Velocity</h3>
                    <p className={`text-xs ${muted}`}>Daily verified redirect volume across your workspace.</p>
                    {workspaceAnalytics.dailyClicks.length === 0 ? (
                      <p className={`mt-6 py-6 text-center text-xs ${muted}`}>No click events recorded in the last 7 days yet.</p>
                    ) : (
                      <div className="mt-5 space-y-2.5">
                        {workspaceAnalytics.dailyClicks.map((d) => {
                          const maxDay = Math.max(1, ...workspaceAnalytics.dailyClicks.map((x) => x.count));
                          const pct = Math.max(6, Math.round((d.count / maxDay) * 100));
                          return (
                            <div key={d.date} className="flex items-center gap-3 text-xs">
                              <span className={`w-24 font-mono ${muted}`}>{d.date}</span>
                              <div className={`h-2.5 flex-1 overflow-hidden rounded-full ${dark ? "bg-zinc-800" : "bg-zinc-100"}`}>
                                <div className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-cyan-500" style={{ width: `${pct}%` }} />
                              </div>
                              <span className="w-10 text-right font-mono font-semibold">{d.count}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  <section className="grid gap-4 md:grid-cols-3">
                    {[
                      { title: "Devices", rows: workspaceAnalytics.devices },
                      { title: "Browsers", rows: workspaceAnalytics.browsers },
                      { title: "Top Referrers", rows: workspaceAnalytics.referrers },
                    ].map((panel) => {
                      const panelTotal = Math.max(1, panel.rows.reduce((s, r) => s + r.count, 0));
                      return (
                        <div key={panel.title} className={`rounded-xl p-5 ${cardBg}`}>
                          <h3 className="text-xs font-bold uppercase tracking-wider">{panel.title}</h3>
                          {panel.rows.length === 0 ? (
                            <p className={`mt-4 text-xs ${muted}`}>No data recorded yet</p>
                          ) : (
                            <div className="mt-3 space-y-2.5">
                              {panel.rows.map((r) => {
                                const pct = Math.round((r.count / panelTotal) * 100);
                                return (
                                  <div key={r.label} className="space-y-1 text-xs">
                                    <div className="flex justify-between gap-2">
                                      <span className="truncate font-medium">{r.label}</span>
                                      <span className="font-mono font-semibold text-emerald-600">{r.count} ({pct}%)</span>
                                    </div>
                                    <div className={`h-1.5 w-full overflow-hidden rounded-full ${dark ? "bg-zinc-800" : "bg-zinc-100"}`}>
                                      <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </section>

                                    <section className={`overflow-hidden rounded-2xl border-t-4 border-t-indigo-500 ${cardBg}`}>
                    <div
                      className={`flex items-center justify-between border-b px-6 py-4 ${
                        dark ? "border-slate-800 bg-slate-900/50" : "border-slate-200/80 bg-slate-50/70"
                      }`}
                    >
                      <div>
                        <h3 className="text-sm font-bold tracking-tight">Top Performing Links</h3>
                        <p className={`mt-0.5 text-xs ${muted}`}>
                          Ranked by verified click volume across your workspace.
                        </p>
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                          dark
                            ? "bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/30"
                            : "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200"
                        }`}
                      >
                        Top {workspaceAnalytics.topLinks.length}
                      </span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr
                            className={`border-b text-[11px] uppercase tracking-wider ${
                              dark
                                ? "border-slate-800 bg-slate-900/30 text-slate-400"
                                : "border-slate-200/80 bg-slate-50/90 text-slate-500"
                            }`}
                          >
                            <th className="py-3 pl-6 pr-3 font-semibold w-12">Rank</th>
                            <th className="py-3 px-3 font-semibold">Short Link</th>
                            <th className="py-3 px-3 font-semibold">Destination</th>
                            <th className="py-3 px-3 font-semibold text-right">Clicks</th>
                            <th className="py-3 pl-3 pr-6 font-semibold text-right">Inspect</th>
                          </tr>
                        </thead>
                        <tbody className={`divide-y ${dark ? "divide-slate-800/80" : "divide-slate-100"}`}>
                          {workspaceAnalytics.topLinks.map((item, idx) => (
                            <tr
                              key={item.id}
                              className={`transition-colors ${
                                dark ? "hover:bg-slate-800/40" : "hover:bg-emerald-50/40"
                              }`}
                            >
                              <td className="py-3.5 pl-6 pr-3">
                                <span
                                  className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold ${
                                    idx === 0
                                      ? dark
                                        ? "bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40"
                                        : "bg-amber-100 text-amber-800 ring-1 ring-amber-300"
                                      : idx === 1
                                        ? dark
                                          ? "bg-slate-700 text-slate-200"
                                          : "bg-slate-200 text-slate-700"
                                        : idx === 2
                                          ? dark
                                            ? "bg-orange-500/20 text-orange-300"
                                            : "bg-orange-100 text-orange-800"
                                          : dark
                                            ? "bg-slate-800/80 text-slate-400"
                                            : "bg-slate-100 text-slate-500"
                                  }`}
                                >
                                  {idx + 1}
                                </span>
                              </td>
                              <td className="py-3.5 px-3">
                                <span
                                  className={`inline-flex items-center rounded-md px-2.5 py-1 font-mono text-xs font-semibold ${
                                    dark
                                      ? "bg-emerald-500/10 text-emerald-400 ring-1 ring-emerald-500/25"
                                      : "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80"
                                  }`}
                                >
                                  {`${import.meta.env.VITE_DISPLAY_DOMAIN || "velo.sh"}/${item.slug}`}
                                </span>
                              </td>
                              <td className={`py-3.5 px-3 max-w-md truncate ${muted}`}>
                                {item.destinationUrl}
                              </td>
                              <td className="py-3.5 px-3 text-right">
                                <span
                                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-xs font-bold ${
                                    item.clicks > 0
                                      ? dark
                                        ? "bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30"
                                        : "bg-sky-50 text-sky-700 ring-1 ring-sky-200"
                                      : dark
                                        ? "bg-slate-800 text-slate-400"
                                        : "bg-slate-100 text-slate-500"
                                  }`}
                                >
                                  {item.clicks}
                                </span>
                              </td>
                              <td className="py-3.5 pl-3 pr-6 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleOpenAnalytics(item.slug)}
                                  className={`rounded-lg border px-3 py-1.5 text-[11px] font-semibold transition ${
                                    dark
                                      ? "border-indigo-500/30 bg-indigo-500/10 text-indigo-300 hover:bg-indigo-500/20"
                                      : "border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
                                  }`}
                                >
                                  Details →
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </>
              ) : null}
            </div>
          ) : (
            <>
              {/* Dedicated Page Navigation Tabs */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className={`inline-flex rounded-xl border p-1 ${dark ? "border-zinc-800 bg-zinc-900/90" : "border-slate-200/90 bg-white shadow-sm"}`}>
                  {[
                    { id: "create" as const, label: "Create Link" },
                    { id: "links" as const, label: `Your Links (${links.length})` },
                    { id: "analytics" as const, label: "Analytics" },
                  ].map((tab) => {
                    const isCurrent = activeView === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => {
                          setActiveView(tab.id);
                          if (tab.id === "analytics") loadWorkspaceAnalytics();
                        }}
                        className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition-all ${
                          isCurrent
                            ? "bg-emerald-600 text-white shadow-sm"
                            : dark
                            ? "text-zinc-400 hover:text-white"
                            : "text-slate-600 hover:text-slate-950"
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
                {activeView === "create" && links.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveView("links")}
                    className="text-xs font-semibold text-emerald-600 hover:text-emerald-500 transition"
                  >
                    Manage all {links.length} links &rarr;
                  </button>
                )}
              </div>
          {/* KPI Row */}
          <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className={`rounded-xl border-t-4 border-t-indigo-500 p-5 ${cardBg}`}>
              <p className={`text-xs font-medium ${muted}`}>Total Links</p>
              <p className="mt-2 text-2xl font-bold tracking-tight">{links.length}</p>
              <p className={`mt-1 text-xs ${muted}`}>Stored in workspace</p>
            </div>
            <div className={`rounded-xl border-t-4 border-t-emerald-500 p-5 ${cardBg}`}>
              <p className={`text-xs font-medium ${muted}`}>Active Links</p>
              <p className="mt-2 text-2xl font-bold tracking-tight">{activeCount}</p>
              <p className={`mt-1 text-xs ${muted}`}>Currently redirecting</p>
            </div>
            <div className={`rounded-xl border-t-4 border-t-sky-500 p-5 ${cardBg}`}>
              <p className={`text-xs font-medium ${muted}`}>Total Clicks</p>
              <p className="mt-2 text-2xl font-bold tracking-tight">{totalClicks}</p>
              <p className={`mt-1 text-xs ${muted}`}>Verified click events</p>
            </div>
            <div className={`rounded-xl border-t-4 border-t-amber-500 p-5 ${cardBg}`}>
              <p className={`text-xs font-medium ${muted}`}>Cache Hit Rate</p>
              <p className="mt-2 text-2xl font-bold tracking-tight text-emerald-600">
                {cacheStats ? `${cacheStats.hitRate}%` : "0%"}
              </p>
              <p className={`mt-1 text-xs ${muted}`}>
                {cacheStats ? `${cacheStats.hits} hits / ${cacheStats.misses} misses` : "Sub-millisecond lookups"}
              </p>
            </div>
          </section>

          {/* Link Composer Card */}
          {activeView === "create" && (
<section className={`rounded-xl p-6 ${cardBg}`}>
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h2 className="text-sm font-bold">Create a short link</h2>
                <p className={`text-xs ${muted}`}>
                  Shorten a destination URL, run an A/B split, or bulk import up to 50 links.
                </p>
              </div>
              <div className={`inline-flex rounded-lg border p-0.5 text-xs font-medium ${subCardBg}`}>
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
                    className={`rounded-md px-3 py-1.5 transition ${
                      mode === tab.id
                        ? dark
                          ? "bg-zinc-800 text-white shadow-sm"
                          : "bg-white text-zinc-950 shadow-sm"
                        : `${muted} hover:text-zinc-900 dark:hover:text-zinc-200`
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
                    <label className={`mb-1.5 block text-xs font-medium ${muted}`}>
                      Destination URL {mode === "ab" ? "(Variant A)" : ""}
                    </label>
                    <input
                      ref={urlInputRef}
                      type="text" inputMode="url"
                      required
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://example.com/your-long-campaign-url"
                      className={`w-full rounded-lg border px-3.5 py-2 text-sm outline-none focus:ring-2 ${inputCls}`}
                    />
                  </div>
                  <div className="md:col-span-4">
                    <label className={`mb-1.5 block text-xs font-medium ${muted}`}>
                      Custom Alias (Optional)
                    </label>
                    <div className={`flex items-center overflow-hidden rounded-lg border focus-within:ring-2 ${inputCls}`}>
                      <span className={`border-r px-3 py-2 font-mono text-xs ${dark ? "border-zinc-800 bg-zinc-900 text-zinc-400" : "border-zinc-200 velo-canvas-light text-zinc-500"}`}>
                        /
                      </span>
                      <input
                        type="text"
                        maxLength={12} value={customSlug}
                        onChange={(e) => setCustomSlug(e.target.value)}
                        placeholder="summer-launch"
                        className="w-full bg-transparent px-3 py-2 text-sm outline-none"
                      />
                    </div>
                  </div>
                  <div className="flex items-end md:col-span-2">
                    <button
                      type="submit"
                      disabled={submitting}
                      className={`w-full rounded-lg px-4 py-2 text-sm ${primaryBtn}`}
                    >
                      {submitting ? "Creating..." : "Create Link"}
                    </button>
                  </div>
                </div>

                {mode === "ab" && (
                  <div className={`grid gap-4 rounded-lg border p-4 sm:grid-cols-3 ${subCardBg}`}>
                    <div className="sm:col-span-2">
                      <label className={`block text-xs font-medium ${muted}`}>
                        Variant B Destination URL
                      </label>
                      <input
                        type="text" inputMode="url"
                        required
                        value={abUrl}
                        onChange={(e) => setAbUrl(e.target.value)}
                        placeholder="https://example.com/landing-page-b"
                        className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`}
                      />
                    </div>
                    <div>
                      <label className={`block text-xs font-medium ${muted}`}>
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
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${btnGhost}`}
                  >
                    {showAdvanced ? "Hide Link Settings" : "+ Title, Expiration & Click Limit"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowUtm((v) => !v)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${btnGhost}`}
                  >
                    {showUtm ? "Hide UTM Builder" : "+ Campaign Parameters (UTM)"}
                  </button>
                </div>

                {showAdvanced && (
                  <div className={`grid gap-3 rounded-lg border p-4 sm:grid-cols-3 ${subCardBg}`}>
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
                    <div className="sm:col-span-3">
                      <label className={`block text-xs font-medium ${muted}`}>Webhook URL (HMAC-SHA256 Signed Events, Optional)</label>
                      <input
                        type="text" inputMode="url"
                        value={webhookUrl}
                        onChange={(e) => setWebhookUrl(e.target.value)}
                        placeholder="https://webhook.site/your-endpoint"
                        className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`}
                      />
                    </div>
                  </div>
                )}

                {showUtm && (
                  <div className={`space-y-3 rounded-lg border p-4 ${subCardBg}`}>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <input type="text" value={utmSource} onChange={(e) => setUtmSource(e.target.value)} placeholder="utm_source (google, newsletter)" className={`rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`} />
                      <input type="text" value={utmMedium} onChange={(e) => setUtmMedium(e.target.value)} placeholder="utm_medium (cpc, email)" className={`rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`} />
                      <input type="text" value={utmCampaign} onChange={(e) => setUtmCampaign(e.target.value)} placeholder="utm_campaign (spring_sale)" className={`rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`} />
                      <input type="text" value={utmTerm} onChange={(e) => setUtmTerm(e.target.value)} placeholder="utm_term (optional)" className={`rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`} />
                      <input type="text" value={utmContent} onChange={(e) => setUtmContent(e.target.value)} placeholder="utm_content (optional)" className={`rounded-lg border px-3 py-2 text-sm outline-none sm:col-span-2 ${inputCls}`} />
                    </div>
                    {utmPreview && (
                      <div className={`rounded-lg border p-2.5 font-mono text-xs break-all ${dark ? "border-zinc-800 bg-zinc-950 text-zinc-300" : "border-zinc-200 bg-white text-zinc-700"}`}>
                        <span className="font-semibold text-emerald-600">Preview: </span>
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
                  className={`w-full rounded-lg border p-3.5 text-sm outline-none focus:ring-2 ${inputCls}`}
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className={`rounded-lg px-5 py-2 text-sm ${primaryBtn}`}
                >
                  {submitting ? "Importing Links..." : "Shorten Batch (Up to 50)"}
                </button>
              </form>
            )}

            {formError && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
                {formError}
              </div>
            )}

            {latestLink ? (false && (<div className={`mt-5 flex flex-col items-start justify-between gap-4 rounded-xl border p-4 sm:flex-row sm:items-center ${subCardBg}`}>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-600">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    Short Link Ready
                  </p>
                  <a
                    href={latestLink?.shortUrl ?? ""}
                    target="_blank"
                    rel="noreferrer"
                    className="block truncate font-mono text-base font-bold hover:underline"
                  >
                    {latestLink?.shortUrl ?? ""}
                  </a>
                  <p className={`truncate text-xs ${muted}`}>{latestLink?.destinationUrl ?? ""}</p>
                  <div className="flex flex-wrap gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => handleCopy(latestLink?.shortUrl ?? "", latestLink?.slug ?? "")}
                      className={`rounded-lg px-3 py-1.5 text-xs ${primaryBtn}`}
                    >
                      {copiedSlug === latestLink?.slug ? "Copied!" : "Copy Short Link"}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRunTrace(latestLink?.slug ?? "")}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${btnGhost}`}
                    >
                      Check Health &amp; Speed
                    </button>
                    <a
                      href={latestLink?.shortUrl ?? ""}
                      target="_blank"
                      rel="noreferrer"
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${btnGhost}`}
                    >
                      Test Redirect
                    </a>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setQrLink(latestLink)}
                  className="shrink-0 rounded-lg border border-zinc-200 bg-white p-1.5 shadow-sm transition hover:scale-105"
                  title="Open QR Code"
                >
                  <img
                    src={`https://api.qrserver.com/v1/create-qr-code/?size=84x84&data=${encodeURIComponent(latestLink?.shortUrl ?? "")}`}
                    alt="QR Code"
                    className="h-20 w-20"
                  />
                </button>
              </div>)) : null}
          </section>
)}

          {/* Links Directory */}
          {activeView === "links" && (
<section className={`rounded-xl p-6 ${cardBg}`}>
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold">Your Links</h2>
                <span className={`rounded-md px-2 py-0.5 font-mono text-[11px] ${subCardBg} ${muted}`}>
                  {visibleLinks.length}
                </span>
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
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
                {loadError}
              </div>
            )}

            {loadingLinks ? (
              <p className={`py-12 text-center text-sm ${muted}`}>Loading links...</p>
            ) : visibleLinks.length === 0 ? (
              <div className={`mt-5 rounded-xl border border-dashed py-12 px-4 text-center ${dark ? "border-zinc-800" : "border-zinc-300 velo-canvas-light/60"}`}>
                <h3 className="text-sm font-semibold">No links yet</h3>
                <p className={`mx-auto mt-1 max-w-sm text-xs ${muted}`}>
                  Paste any URL in the composer above to generate a cached short link with QR code and click analytics.
                </p>
                <button
                  type="button"
                  onClick={fillDemoLink}
                  className={`mt-4 rounded-lg border px-4 py-2 text-xs font-medium transition ${btnGhost}`}
                >
                  Load Example Campaign Link
                </button>
              </div>
            ) : (
              <div className={`mt-4 divide-y rounded-xl border ${dark ? "divide-zinc-800/80 border-zinc-800/80" : "divide-zinc-200/80 border-zinc-200/80"}`}>
                {visibleLinks.map((item) => {
                  const favicon = getFaviconUrl(item.originalUrl);
                  const capPct =
                    item.maxClicks && item.maxClicks > 0
                      ? Math.min(100, Math.round((item.clicks / item.maxClicks) * 100))
                      : null;

                  return (
                    <div
                      key={item.id}
                      className={`flex flex-col justify-between gap-4 p-4 transition sm:flex-row sm:items-center ${
                        dark ? "hover:bg-zinc-900/60" : "hover:velo-canvas-light/90"
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-3.5">
                        <div className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${subCardBg}`}>
                          {favicon ? (
                            <img src={favicon} alt="" className="h-4 w-4 rounded-sm" />
                          ) : (
                            <span className="text-xs font-bold uppercase text-zinc-500">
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
                              className="font-mono text-sm font-semibold hover:underline"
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

                            {/* Restraint: dot-based status indicator instead of loud pastel pills */}
                            <span className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${muted}`}>
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  item.isExpired
                                    ? "bg-red-500"
                                    : !item.isActive
                                    ? "bg-amber-500"
                                    : "bg-emerald-500"
                                }`}
                              />
                              {item.isExpired
                                ? item.isClickLimitReached
                                  ? "Limit Reached"
                                  : "Expired"
                                : !item.isActive
                                ? "Paused"
                                : "Active"}
                            </span>

                            {item.abDestinationUrl && (
                              <span className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-medium ${subCardBg} ${muted}`}>
                                A/B {item.abSplitPercent}/{100 - item.abSplitPercent}
                              </span>
                            )}
                            {item.utm.utmCampaign && (
                              <span className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] ${subCardBg} ${muted}`}>
                                utm:{item.utm.utmCampaign}
                              </span>
                            )}
                          </div>

                          <p className={`mt-1 truncate text-xs ${muted}`} title={item.destinationUrl}>
                            {item.title ? (
                              <strong className={dark ? "text-zinc-200" : "text-zinc-800"}>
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
                                <div className={`h-1.5 w-16 overflow-hidden rounded-full ${dark ? "bg-zinc-800" : "bg-zinc-200"}`}>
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

                      {/* Calm, neutral action bar (color appears only on hover for destructive actions) */}
                      <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                        <button
                          type="button"
                          onClick={() => handleOpenAnalytics(item.slug)}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${btnGhost}`}
                        >
                          <span className="font-mono">{item.clicks}</span>
                          <span className={`font-normal ${muted}`}>clicks</span>
                        </button>

                        <button
                          type="button"
                          disabled={tracingSlug === item.slug}
                          onClick={() => handleRunTrace(item.slug)}
                          className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${btnGhost}`}
                        >
                          {tracingSlug === item.slug ? "..." : "Health"}
                        </button>
                        {item.webhookUrl && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const res = await testLinkWebhook(item.slug);
                                showToast(
                                  res.data.ok
                                    ? `Webhook delivered (HTTP ${res.data.status}) · HMAC signed`
                                    : `Webhook failed (${res.data.status ?? "Timeout"})`
                                );
                              } catch (err) {
                                setLoadError(err instanceof Error ? err.message : "Webhook test failed.");
                              }
                            }}
                            className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${btnGhost} hover:border-emerald-400 hover:text-emerald-600`}
                          >
                            Webhook
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => setQrLink(item)}
                          className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${dark ? "border-violet-500/30 bg-violet-500/10 text-violet-300 hover:bg-violet-500/20" : "border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100"}`}
                        >
                          QR
                        </button>

                        <button
                          type="button"
                          onClick={() => openEditModal(item)}
                          className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${dark ? "border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700" : "border-slate-200 bg-slate-100/80 text-slate-700 hover:bg-slate-200/80"}`}
                        >
                          Edit
                        </button>

                        <button
                          type="button"
                          disabled={busySlug === item.slug}
                          onClick={() => handleToggleActive(item)}
                          className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${dark ? "border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20" : "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100"}`}
                        >
                          {item.isActive ? "Pause" : "Resume"}
                        </button>

                        <button
                          type="button"
                          disabled={busySlug === item.slug}
                          onClick={() => handleDelete(item.slug)}
                          className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${dark ? "border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20" : "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"}`}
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
)}
            </>
          )}
        </main>
      </div>

      {/* Link Health & Redirect Speed Inspector Modal */}
      {traceData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-sm">
          <div className={`w-full max-w-lg rounded-2xl p-6 shadow-2xl ${cardBg}`}>
            <div className="flex items-center justify-between border-b border-inherit pb-3">
              <div>
                <h3 className="text-sm font-bold">Link Health &amp; Redirect Inspector</h3>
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
                <p className="mt-1 font-mono text-lg font-bold">{traceData.lookupMs} ms</p>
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
                className={`rounded-lg px-4 py-2 text-xs ${primaryBtn}`}
              >
                {tracingSlug === traceData.slug ? "Checking..." : "Re-run Check"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bitly-Style "Your link is ready!" Modal */}
      {bulkCreatedModal && bulkCreatedModal.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
          onClick={() => setBulkCreatedModal(null)}
        >
          <div
            className={`w-full max-w-[540px] rounded-2xl p-6 shadow-2xl ${
              dark ? "bg-[#111622] border border-slate-800 text-white" : "bg-white text-slate-900"
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-xl font-bold tracking-tight">
                  Your {bulkCreatedModal.length} {bulkCreatedModal.length === 1 ? "link is" : "links are"} ready! 🎉
                </h2>
                <p className={`mt-0.5 text-xs ${muted}`}>
                  Copy individual short links below or copy the entire batch at once.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBulkCreatedModal(null)}
                aria-label="Close modal"
                className={`rounded-lg p-1.5 transition ${
                  dark ? "text-slate-400 hover:bg-slate-800 hover:text-white" : "text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                }`}
              >
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Scrollable Created Links List */}
            <div
              className={`max-h-72 space-y-2 overflow-y-auto rounded-xl p-3 ${
                dark ? "bg-emerald-950/20 border border-slate-800" : "bg-[#F3F8F6] border border-emerald-100"
              }`}
            >
              {bulkCreatedModal.map((item) => (
                <div
                  key={item.slug}
                  className={`flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 ${
                    dark ? "border-slate-800 bg-[#111622]" : "border-slate-200/80 bg-white"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <a
                      href={item.shortUrl}
                      target="_blank"
                      rel="noreferrer"
                      className={`block truncate text-sm font-bold hover:underline ${
                        dark ? "text-emerald-400" : "text-emerald-600"
                      }`}
                    >
                      {`${import.meta.env.VITE_DISPLAY_DOMAIN || "velo.sh"}/${item.slug}`}
                    </a>
                    <p className={`truncate text-xs ${muted}`}>{item.destinationUrl}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(item.shortUrl);
                      showToast(`Copied /${item.slug}`);
                    }}
                    className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                      dark
                        ? "border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10"
                        : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                    }`}
                  >
                    Copy
                  </button>
                </div>
              ))}
            </div>

            {/* Footer Actions */}
            <div className="mt-5 flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => {
                  const allUrls = bulkCreatedModal.map((item) => item.shortUrl).join("\n");
                  navigator.clipboard.writeText(allUrls);
                  showToast(`Copied all ${bulkCreatedModal.length} links!`);
                }}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700"
              >
                Copy all links
              </button>
              <button
                type="button"
                onClick={() => {
                  setBulkCreatedModal(null);
                  setActiveView("links");
                }}
                className={`rounded-lg border px-4 py-2 text-sm font-semibold transition ${
                  dark
                    ? "border-slate-700 text-slate-200 hover:bg-slate-800"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                Your Links →
              </button>
            </div>
          </div>
        </div>
      )}

      {createdLinkModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <div className={`w-full max-w-md rounded-2xl p-6 shadow-2xl ${cardBg}`}>
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-extrabold tracking-tight">Your link is ready!</h3>
              <button
                type="button"
                onClick={() => setCreatedLinkModal(null)}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border text-xs ${btnGhost}`}
                aria-label="Close"
              >
                &times;
              </button>
            </div>
            <p className={`mt-1 text-xs ${muted}`}>
              Copy your short link below or inspect its analytics and QR code.
            </p>

            <div className={`mt-5 rounded-xl border p-5 text-center ${dark ? "border-emerald-500/30 bg-emerald-950/20" : "border-emerald-200/80 bg-emerald-50/60"}`}>
              <a
                href={createdLinkModal.shortUrl}
                target="_blank"
                rel="noreferrer"
                className="block truncate font-mono text-lg font-extrabold text-emerald-600 hover:underline dark:text-emerald-400"
              >
                {`${import.meta.env.VITE_DISPLAY_DOMAIN || "velo.sh"}/${createdLinkModal.slug}`}
              </a>

              <div className="mt-4 flex items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    const slug = createdLinkModal.slug;
                    setCreatedLinkModal(null);
                    handleOpenAnalytics(slug);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-4 py-2 text-xs font-semibold transition ${btnGhost}`}
                >
                  View link details
                </button>
                <button
                  type="button"
                  onClick={() => { navigator.clipboard.writeText(createdLinkModal.shortUrl); showToast("Short link copied!"); }}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs ${primaryBtn}`}
                >
                  Copy link
                </button>
              </div>
            </div>

            <div className={`mt-4 flex items-center justify-between rounded-xl border px-4 py-3 ${subCardBg}`}>
              <div className="min-w-0">
                <p className="text-xs font-semibold">Manage all your links</p>
                <p className={`truncate text-[11px] ${muted}`}>Edit, pause, trace health, or export CSV.</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = createdLinkModal;
                    setCreatedLinkModal(null);
                    setQrLink(target);
                  }}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${dark ? "border-violet-500/30 bg-violet-500/10 text-violet-300 hover:bg-violet-500/20" : "border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100"}`}
                >
                  QR
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreatedLinkModal(null);
                    setActiveView("links");
                  }}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${btnGhost}`}
                >
                  Your Links &rarr;
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Webhooks & Signed Events Modal */}
      {showWebhooksModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-sm">
          <div className={`w-full max-w-xl rounded-2xl p-6 shadow-2xl ${cardBg}`}>
            <div className="flex items-center justify-between border-b border-inherit pb-3">
              <div>
                <h3 className="text-sm font-bold">Signed Webhooks (HMAC-SHA256)</h3>
                <p className={`text-xs ${muted}`}>
                  Async POST payloads signed with <code className="font-mono">X-Velo-Signature: sha256=...</code>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowWebhooksModal(false)}
                className={`rounded-lg border px-2.5 py-1 text-xs ${btnGhost}`}
              >
                Close
              </button>
            </div>

            <div className="mt-4 space-y-3">
              {links.filter((l) => Boolean(l.webhookUrl)).length === 0 ? (
                <div className={`rounded-xl border border-dashed p-6 text-center ${subCardBg}`}>
                  <p className="text-sm font-semibold">No webhooks configured yet</p>
                  <p className={`mt-1 text-xs ${muted}`}>
                    Add a Webhook URL under Link Settings when creating a link to receive real-time signed events.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setShowWebhooksModal(false);
                      setActiveView("links");
                      setMode("single");
                      setShowAdvanced(true);
                      setTimeout(() => urlInputRef.current?.focus(), 50);
                    }}
                    className={`mt-4 rounded-lg px-4 py-2 text-xs ${primaryBtn}`}
                  >
                    + Configure Webhook on New Link
                  </button>
                </div>
              ) : (
                links
                  .filter((l) => Boolean(l.webhookUrl))
                  .map((item) => (
                    <div
                      key={item.id}
                      className={`flex items-center justify-between gap-3 rounded-xl border p-3.5 ${subCardBg}`}
                    >
                      <div className="min-w-0">
                        <p className="font-mono text-xs font-bold text-emerald-600">/{item.slug}</p>
                        <p className={`truncate font-mono text-[11px] ${muted}`}>{item.webhookUrl}</p>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const res = await testLinkWebhook(item.slug);
                            showToast(
                              res.data.ok
                                ? `Webhook delivered (HTTP ${res.data.status}) · HMAC signed`
                                : `Webhook failed (${res.data.status ?? "Timeout"})`
                            );
                          } catch (err) {
                            setLoadError(err instanceof Error ? err.message : "Webhook test failed.");
                          }
                        }}
                        className={`shrink-0 rounded-lg px-3 py-1.5 text-xs ${primaryBtn}`}
                      >
                        Send Test
                      </button>
                    </div>
                  ))
              )}
            </div>
          </div>
        </div>
      )}
      {/* Click Analytics Modal + CSV Export */}
      {(loadingAnalytics || analyticsData) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-sm">
          <div className={`max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl p-6 shadow-2xl ${cardBg}`}>
            <div className="flex items-center justify-between border-b border-inherit pb-3">
              <div>
                <h3 className="text-sm font-bold">
                  Click Analytics {analyticsData ? `/${analyticsData.link.slug}` : ""}
                </h3>
                {analyticsData?.link.title && <p className={`text-xs ${muted}`}>{analyticsData.link.title}</p>}
              </div>
              <div className="flex items-center gap-2">
                {analyticsData && (
                  <button
                    type="button"
                    onClick={() => handleExportCsv(analyticsData)}
                    className={`rounded-lg px-3 py-1 text-xs ${primaryBtn}`}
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
                  <div className={`rounded-xl border p-4 ${subCardBg}`}>
                    <h4 className={`text-xs font-semibold uppercase ${muted}`}>
                      A/B Traffic Split ({analyticsData.link.abSplitPercent}% A / {100 - analyticsData.link.abSplitPercent}% B)
                    </h4>
                    <div className="mt-2 grid grid-cols-2 gap-3">
                      {["A", "B"].map((v) => {
                        const hit = analyticsData.variants.find((x) => x.label === v)?.count ?? 0;
                        return (
                          <div key={v} className={`rounded-lg p-3 ${cardBg}`}>
                            <p className={`text-xs ${muted}`}>Variant {v}</p>
                            <p className="text-xl font-bold">{hit} clicks</p>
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
                          <div className={`h-2 flex-1 rounded-full ${dark ? "bg-zinc-800" : "bg-zinc-200"}`}>
                            <div
                              className="h-2 rounded-full bg-emerald-500"
                              style={{
                                width: `${Math.max(8, Math.round((d.count / Math.max(1, analyticsData.totalClicks)) * 100))}%`,
                              }}
                            />
                          </div>
                          <span className="w-8 text-right font-mono font-semibold">{d.count}</span>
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
                              <span className="font-mono font-semibold">{r.count}</span>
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-sm">
          <div className={`w-full max-w-sm rounded-2xl p-6 text-center shadow-2xl ${cardBg}`}>
            <h3 className="text-sm font-bold">QR Code for /{qrLink.slug}</h3>
            <p className={`mt-1 truncate font-mono text-xs ${muted}`}>{qrLink.shortUrl}</p>
            <div className="mx-auto my-5 inline-block rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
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
                className={`rounded-lg px-4 py-2 text-xs ${primaryBtn}`}
              >
                Download PNG
              </a>
              <button type="button" onClick={() => setQrLink(null)} className={`rounded-lg border px-4 py-2 text-xs font-medium ${btnGhost}`}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

            {/* Edit Link Modal */}
      {editingLink && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
          onClick={() => setEditingLink(null)}
        >
          <form
            onSubmit={handleSaveEdit}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md overflow-hidden rounded-2xl shadow-2xl ${cardBg}`}
          >
            {/* Header */}
            <div
              className={`flex items-center justify-between border-b px-6 py-4 ${
                dark ? "border-slate-800 bg-slate-900/50" : "border-slate-100 bg-slate-50/70"
              }`}
            >
              <div>
                <h3 className="text-base font-bold tracking-tight">Edit Short Link</h3>
                <span
                  className={`mt-1 inline-flex items-center rounded-md px-2 py-0.5 font-mono text-xs font-semibold ${
                    dark
                      ? "bg-emerald-500/10 text-emerald-400 ring-1 ring-emerald-500/25"
                      : "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80"
                  }`}
                >
                  {`${import.meta.env.VITE_DISPLAY_DOMAIN || "velo.sh"}/${editingLink.slug}`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setEditingLink(null)}
                aria-label="Close edit modal"
                className={`rounded-lg p-1.5 transition ${
                  dark
                    ? "text-slate-400 hover:bg-slate-800 hover:text-white"
                    : "text-slate-400 hover:bg-slate-200/60 hover:text-slate-700"
                }`}
              >
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Body */}
            <div className="space-y-4 p-6">
              <div>
                <label className={`block text-xs font-semibold ${muted}`}>Link Title</label>
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  placeholder="e.g. Summer Campaign Landing Page"
                  className={`mt-1.5 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`}
                />
              </div>
              <div>
                <label className={`block text-xs font-semibold ${muted}`}>Destination URL</label>
                <input
                  type="text"
                  inputMode="url"
                  required
                  value={editUrl}
                  onChange={(e) => setEditUrl(e.target.value)}
                  placeholder="https://example.com/landing-page"
                  className={`mt-1.5 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={`block text-xs font-semibold ${muted}`}>Expiration Date</label>
                  <input
                    type="datetime-local"
                    value={editExpiresAt}
                    onChange={(e) => setEditExpiresAt(e.target.value)}
                    className={`mt-1.5 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`}
                  />
                </div>
                <div>
                  <label className={`block text-xs font-semibold ${muted}`}>Click Limit</label>
                  <input
                    type="number"
                    min={1}
                    value={editMaxClicks}
                    onChange={(e) => setEditMaxClicks(e.target.value)}
                    placeholder="Unlimited"
                    className={`mt-1.5 w-full rounded-lg border px-3 py-2 text-sm outline-none ${inputCls}`}
                  />
                </div>
              </div>
            </div>

            {/* Footer */}
            <div
              className={`flex items-center justify-end gap-2.5 border-t px-6 py-4 ${
                dark ? "border-slate-800 bg-slate-900/30" : "border-slate-100 bg-slate-50/50"
              }`}
            >
              <button
                type="button"
                onClick={() => setEditingLink(null)}
                className={`rounded-lg border px-4 py-2 text-xs font-semibold ${btnGhost}`}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className={`rounded-lg px-4 py-2 text-xs font-semibold ${primaryBtn}`}
              >
                {savingEdit ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Floating Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-lg bg-zinc-950 px-4 py-2.5 text-xs font-medium text-white shadow-xl ring-1 ring-white/10">
          {toast}
        </div>
      )}
    </div>
  );
}



































