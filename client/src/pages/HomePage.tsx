import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import {
  CacheStats,
  createShortUrl,
  deleteShortUrl,
  fetchUrls,
  ShortUrlRecord,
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
  const [url, setUrl] = useState("");
  const [customSlug, setCustomSlug] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [utmSource, setUtmSource] = useState("");
  const [utmMedium, setUtmMedium] = useState("");
  const [utmCampaign, setUtmCampaign] = useState("");
  const [utmTerm, setUtmTerm] = useState("");
  const [utmContent, setUtmContent] = useState("");

  const [showOptions, setShowOptions] = useState(false);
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
  const [deletingSlug, setDeletingSlug] = useState<string | null>(null);

  const loadLinks = useCallback(async () => {
    try {
      setLoadError(null);
      const res = await fetchUrls();
      setLinks(res.data);
      setCacheStats(res.cache);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Failed to load shortened links."
      );
    } finally {
      setLoadingLinks(false);
    }
  }, []);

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
        item.originalUrl.toLowerCase().includes(q) ||
        (item.utm.utmCampaign || "").toLowerCase().includes(q)
    );
  }, [links, search]);

  const totalClicks = useMemo(
    () => links.reduce((sum, item) => sum + item.clicks, 0),
    [links]
  );
  const activeCount = useMemo(
    () => links.filter((item) => !item.isExpired).length,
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

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (!isValidHttpUrl(url)) {
      setFormError("Please enter a valid URL starting with http:// or https://.");
      return;
    }

    if (customSlug.trim() && !/^[a-zA-Z0-9_-]{3,32}$/.test(customSlug.trim())) {
      setFormError(
        "Custom slug must be 3-32 characters (letters, numbers, hyphens, or underscores)."
      );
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
      setCustomSlug("");
      setExpiresAt("");
      setUtmSource("");
      setUtmMedium("");
      setUtmCampaign("");
      setUtmTerm("");
      setUtmContent("");
      await loadLinks();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Could not shorten URL."
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(slug: string) {
    setDeletingSlug(slug);
    try {
      await deleteShortUrl(slug);
      if (latestLink?.slug === slug) setLatestLink(null);
      await loadLinks();
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Failed to delete link."
      );
    } finally {
      setDeletingSlug(null);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 font-bold text-white shadow-sm">
              S
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-slate-900">
                ShortLink
              </h1>
              <p className="text-xs text-slate-500">
                Fast URL Shortener &amp; Campaign Tracker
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

      <main className="mx-auto max-w-5xl space-y-8 px-4 py-8">
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-xl font-bold text-slate-900">
            Shorten a long link
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Paste any URL below. Add a custom slug, expiration date, or UTM
            campaign parameters if needed.
          </p>

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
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
                className="rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? "Shortening..." : "Shorten URL"}
              </button>
            </div>

            <div className="flex flex-wrap gap-3 pt-1">
              <button
                type="button"
                onClick={() => setShowOptions((v) => !v)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {showOptions ? "- Hide Link Options" : "+ Custom Slug & Expiry"}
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
              <div className="grid gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Custom Slug (optional)
                  </label>
                  <input
                    type="text"
                    value={customSlug}
                    onChange={(e) => setCustomSlug(e.target.value)}
                    placeholder="e.g. summer-sale (default: 8 random chars)"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Expiration Date &amp; Time (optional)
                  </label>
                  <input
                    type="datetime-local"
                    value={expiresAt}
                    onChange={(e) => setExpiresAt(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {showUtm && (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      UTM Source
                    </label>
                    <input
                      type="text"
                      value={utmSource}
                      onChange={(e) => setUtmSource(e.target.value)}
                      placeholder="google, newsletter"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      UTM Medium
                    </label>
                    <input
                      type="text"
                      value={utmMedium}
                      onChange={(e) => setUtmMedium(e.target.value)}
                      placeholder="cpc, email, social"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      UTM Campaign
                    </label>
                    <input
                      type="text"
                      value={utmCampaign}
                      onChange={(e) => setUtmCampaign(e.target.value)}
                      placeholder="winter_launch"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      UTM Term (optional)
                    </label>
                    <input
                      type="text"
                      value={utmTerm}
                      onChange={(e) => setUtmTerm(e.target.value)}
                      placeholder="flight_deals"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      UTM Content (optional)
                    </label>
                    <input
                      type="text"
                      value={utmContent}
                      onChange={(e) => setUtmContent(e.target.value)}
                      placeholder="hero_cta_button"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                </div>
                {utmPreview && (
                  <div className="rounded-lg border border-indigo-100 bg-indigo-50/70 p-2.5 text-xs text-indigo-900 break-all">
                    <span className="font-semibold">Destination preview: </span>
                    {utmPreview}
                  </div>
                )}
              </div>
            )}

            {formError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
                {formError}
              </div>
            )}
          </form>

          {latestLink && (
            <div className="mt-6 flex flex-col items-start justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                  Short Link Ready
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
                    onClick={() =>
                      handleCopy(latestLink.shortUrl, latestLink.slug)
                    }
                    className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    {copiedSlug === latestLink.slug
                      ? "Copied!"
                      : "Copy Short Link"}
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
            <p className="mt-1 text-2xl font-bold text-slate-900">
              {links.length}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium text-slate-500">Active Links</p>
            <p className="mt-1 text-2xl font-bold text-emerald-600">
              {activeCount}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium text-slate-500">Total Clicks</p>
            <p className="mt-1 text-2xl font-bold text-indigo-600">
              {totalClicks}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium text-slate-500">
              LRU Cache Hit Rate
            </p>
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
            <h2 className="text-lg font-bold text-slate-900">Your Links</h2>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by slug, URL, or campaign..."
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm sm:w-72"
            />
          </div>

          {loadError && (
            <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {loadError}
            </div>
          )}

          {loadingLinks ? (
            <p className="py-10 text-center text-sm text-slate-500">
              Loading links...
            </p>
          ) : filteredLinks.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">
              {links.length === 0
                ? "No short links yet. Paste a URL above to create your first one."
                : "No links match your search."}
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
                      <td className="py-3 pr-4 font-medium">
                        <a
                          href={item.shortUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-indigo-600 hover:underline"
                        >
                          /{item.slug}
                        </a>
                        {item.utm.utmCampaign && (
                          <span className="ml-2 rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700">
                            {item.utm.utmCampaign}
                          </span>
                        )}
                      </td>
                      <td className="max-w-xs truncate py-3 pr-4 text-slate-600">
                        <span title={item.destinationUrl}>
                          {item.destinationUrl}
                        </span>
                      </td>
                      <td className="py-3 pr-4 font-semibold text-slate-800">
                        {item.clicks}
                      </td>
                      <td className="py-3 pr-4">
                        {item.isExpired ? (
                          <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-700">
                            Expired
                          </span>
                        ) : (
                          <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                            Active
                          </span>
                        )}
                      </td>
                      <td className="py-3 text-right">
                        <div className="inline-flex gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              handleCopy(item.shortUrl, item.slug)
                            }
                            className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            {copiedSlug === item.slug ? "Copied!" : "Copy"}
                          </button>
                          <button
                            type="button"
                            disabled={deletingSlug === item.slug}
                            onClick={() => handleDelete(item.slug)}
                            className="rounded-md border border-red-200 px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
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
    </div>
  );
}
