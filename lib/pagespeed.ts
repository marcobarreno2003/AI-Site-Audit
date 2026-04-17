import type {
  Category,
  CoreVital,
  IssueGroup,
  IssueItem,
  Opportunity,
  PageSpeedMetrics,
  Priority,
  Rating,
  Strategy,
} from "@/types/audit";

const API = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";

const CATEGORY_KEYS: Record<Category, string> = {
  performance: "performance",
  seo: "seo",
  accessibility: "accessibility",
  "best-practices": "best-practices",
};

const VITAL_IDS = [
  "largest-contentful-paint",
  "cumulative-layout-shift",
  "total-blocking-time",
  "first-contentful-paint",
  "speed-index",
] as const;

// Lighthouse audits we surface in the issues table. Keep the list tight: each
// audit needs a human-readable `element` so sales can point at *what* to fix.
// group drives the table section; element answers "where does this live?"
type IssueSpec = { id: string; group: IssueGroup; element: string };

const ISSUE_SPECS: IssueSpec[] = [
  // --- On-page SEO (content signals) ---
  { id: "document-title", group: "on-page-seo", element: "<title>" },
  { id: "meta-description", group: "on-page-seo", element: "<meta>" },
  { id: "link-text", group: "on-page-seo", element: "<a>" },
  { id: "crawlable-anchors", group: "on-page-seo", element: "<a>" },
  { id: "image-alt", group: "on-page-seo", element: "<img>" },
  { id: "heading-order", group: "on-page-seo", element: "<h1>–<h6>" },
  { id: "hreflang", group: "on-page-seo", element: "<link rel=alternate>" },
  { id: "canonical", group: "on-page-seo", element: "<link rel=canonical>" },
  // --- Technical SEO (crawl + config) ---
  { id: "robots-txt", group: "technical-seo", element: "robots.txt" },
  { id: "is-crawlable", group: "technical-seo", element: "robots meta" },
  { id: "http-status-code", group: "technical-seo", element: "HTTP status" },
  { id: "viewport", group: "technical-seo", element: "<meta viewport>" },
  { id: "tap-targets", group: "technical-seo", element: "tap targets" },
  { id: "font-size", group: "technical-seo", element: "legible font sizes" },
  { id: "plugins", group: "technical-seo", element: "page plugins" },
  // --- Performance opportunities/diagnostics ---
  { id: "render-blocking-resources", group: "performance", element: "CSS/JS" },
  { id: "unused-css-rules", group: "performance", element: "CSS" },
  { id: "unused-javascript", group: "performance", element: "JS" },
  { id: "modern-image-formats", group: "performance", element: "<img>" },
  { id: "uses-optimized-images", group: "performance", element: "<img>" },
  { id: "uses-responsive-images", group: "performance", element: "<img>" },
  { id: "offscreen-images", group: "performance", element: "<img>" },
  { id: "server-response-time", group: "performance", element: "server TTFB" },
  { id: "uses-long-cache-ttl", group: "performance", element: "cache headers" },
  { id: "uses-text-compression", group: "performance", element: "compression" },
  { id: "uses-rel-preconnect", group: "performance", element: "<link>" },
  { id: "dom-size", group: "performance", element: "DOM" },
  { id: "legacy-javascript", group: "performance", element: "JS" },
  { id: "efficient-animated-content", group: "performance", element: "animations" },
];

function toRating(score: number | null | undefined): Rating {
  if (score == null) return "needs-improvement";
  if (score >= 0.9) return "good";
  if (score >= 0.5) return "needs-improvement";
  return "poor";
}

// Severity for the issues table: failing is always high; near-pass is medium;
// anything that passed but we still surfaced (shouldn't happen — we filter) is low.
function toPriority(score: number | null): Priority {
  if (score == null) return "medium";
  if (score < 0.5) return "high";
  if (score < 0.9) return "medium";
  return "low";
}

// Audits with numeric savings that aren't just metrics or informational.
function isOpportunity(audit: {
  score: number | null;
  details?: { type?: string; overallSavingsMs?: number };
}): boolean {
  if (audit.score === null) return false;
  if (audit.score >= 0.9) return false;
  const savings = audit.details?.overallSavingsMs ?? 0;
  return savings > 0 || audit.details?.type === "opportunity";
}

export interface PageSpeedOptions {
  strategy?: Strategy;
  apiKey?: string;
  signal?: AbortSignal;
}

/**
 * Structured error thrown by runPageSpeed when the PSI API returns a non-200.
 * The API route surfaces `message` + `hint` to the UI so a sales user sees
 * plain language, not "PageSpeed API 400: { error: { code: ... net::ERR_ABORTED"
 * stack-looking garbage.
 */
export class PageSpeedError extends Error {
  constructor(
    public code: string,
    message: string,
    public hint?: string,
    public httpStatus: number = 502,
  ) {
    super(message);
    this.name = "PageSpeedError";
  }
}

/**
 * Maps raw PSI API error bodies to the short user-facing messages. We match
 * both the Lighthouse-level error codes (FAILED_DOCUMENT_REQUEST etc.) and the
 * underlying Chromium net:: codes, because PSI sometimes only surfaces one.
 */
function mapPageSpeedError(status: number, body: string): {
  code: string;
  message: string;
  hint?: string;
  httpStatus: number;
} {
  let apiMessage = "";
  try {
    const parsed = JSON.parse(body);
    apiMessage = parsed?.error?.message ?? "";
  } catch {
    // keep body as-is
  }
  const hay = apiMessage || body;

  // Page didn't load — most common cause: login wall, bot protection, or the
  // URL pointing at a non-public route.
  if (/FAILED_DOCUMENT_REQUEST|net::ERR_ABORTED|net::ERR_BLOCKED/.test(hay)) {
    return {
      code: "FAILED_DOCUMENT_REQUEST",
      message:
        "This page could not be audited — it likely requires login or blocks automated scans.",
      hint: "Try a public landing page, not an authenticated dashboard or deep link.",
      httpStatus: 400,
    };
  }
  if (/net::ERR_NAME_NOT_RESOLVED|DNS_FAILURE/.test(hay)) {
    return {
      code: "DNS_FAILURE",
      message: "Domain not found.",
      hint: "Check the URL spelling and that the site is live.",
      httpStatus: 400,
    };
  }
  if (/net::ERR_CONNECTION_REFUSED|net::ERR_CONNECTION_RESET|ERRORED_DOCUMENT_REQUEST/.test(hay)) {
    return {
      code: "CONNECTION_REFUSED",
      message: "The server refused the connection or returned an HTTP error.",
      hint: "Confirm the URL is publicly reachable from outside your network.",
      httpStatus: 400,
    };
  }
  if (/net::ERR_CERT|INSECURE_DOCUMENT_REQUEST/.test(hay)) {
    return {
      code: "INSECURE_DOCUMENT_REQUEST",
      message: "The site has an invalid or expired SSL certificate.",
      httpStatus: 400,
    };
  }
  if (/net::ERR_TIMED_OUT|PROTOCOL_TIMEOUT/.test(hay)) {
    return {
      code: "PROTOCOL_TIMEOUT",
      message: "The page took too long to load for Lighthouse.",
      hint: "Try again — it may have been a transient issue.",
      httpStatus: 408,
    };
  }
  if (/NO_FCP|NO_LCP|NO_SPEEDLINE_FRAMES/.test(hay)) {
    return {
      code: "NO_FCP",
      message: "Page loaded but never finished rendering within the timeout.",
      hint: "Try again, or test a simpler page on the same domain.",
      httpStatus: 400,
    };
  }
  if (/NOT_HTML/.test(hay)) {
    return {
      code: "NOT_HTML",
      message: "This URL does not point to an HTML page.",
      hint: "Use a web page — not a PDF, image, or API endpoint.",
      httpStatus: 400,
    };
  }
  if (status === 429 || /rate.?limit|quota/i.test(hay)) {
    return {
      code: "RATE_LIMIT",
      message: "PageSpeed rate limit hit.",
      hint: "Try again in a minute.",
      httpStatus: 429,
    };
  }
  if (status === 403) {
    return {
      code: "FORBIDDEN",
      message: "PageSpeed API rejected the request.",
      hint: "Try again later — this is usually a transient quota issue.",
      httpStatus: 502,
    };
  }
  return {
    code: "UNKNOWN",
    message: "The audit service returned an error.",
    hint: "Try again in a minute. If it persists, the target site may be unreachable.",
    httpStatus: 502,
  };
}

export async function runPageSpeed(url: string, opts: PageSpeedOptions = {}): Promise<PageSpeedMetrics> {
  const strategy: Strategy = opts.strategy ?? "mobile";
  const params = new URLSearchParams({ url, strategy });
  for (const c of Object.values(CATEGORY_KEYS)) params.append("category", c);
  if (opts.apiKey) params.set("key", opts.apiKey);

  const res = await fetch(`${API}?${params.toString()}`, {
    signal: opts.signal,
    // Google's CDN caches; no-store avoids stale within our own edge
    cache: "no-store",
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    const mapped = mapPageSpeedError(res.status, body);
    throw new PageSpeedError(mapped.code, mapped.message, mapped.hint, mapped.httpStatus);
  }
  const data = await res.json();
  const lh = data.lighthouseResult;
  if (!lh) throw new Error("PageSpeed response missing lighthouseResult");

  const scores = {} as Record<Category, number>;
  for (const [cat, key] of Object.entries(CATEGORY_KEYS) as [Category, string][]) {
    const raw = lh.categories?.[key]?.score;
    scores[cat] = raw == null ? 0 : Math.round(raw * 100);
  }

  const audits = lh.audits ?? {};

  const vitals: CoreVital[] = VITAL_IDS.filter((id) => audits[id]).map((id) => {
    const a = audits[id];
    return {
      id,
      title: a.title ?? id,
      displayValue: a.displayValue ?? "",
      numericValue: a.numericValue ?? 0,
      rating: toRating(a.score),
    };
  });

  const opportunities: Opportunity[] = Object.entries(audits)
    .filter(([, a]) => isOpportunity(a as { score: number | null; details?: { type?: string; overallSavingsMs?: number } }))
    .map(([id, a]) => {
      const audit = a as {
        title: string;
        description: string;
        displayValue?: string;
        details?: { overallSavingsMs?: number };
      };
      return {
        id,
        title: audit.title,
        description: audit.description,
        savingsMs: audit.details?.overallSavingsMs ?? 0,
        displayValue: audit.displayValue,
      } satisfies Opportunity;
    })
    .sort((a, b) => b.savingsMs - a.savingsMs)
    .slice(0, 10);

  // Issues table: iterate the fixed spec list, keep only audits that ran and
  // did not fully pass. Keeps the report focused on *actionable* items.
  const issues: IssueItem[] = [];
  for (const spec of ISSUE_SPECS) {
    const a = audits[spec.id] as
      | {
          title?: string;
          score?: number | null;
          displayValue?: string;
          scoreDisplayMode?: string;
          details?: { items?: unknown[] };
        }
      | undefined;
    if (!a) continue;
    // scoreDisplayMode "notApplicable" / "manual" means Lighthouse didn't run it.
    if (a.scoreDisplayMode === "notApplicable" || a.scoreDisplayMode === "manual") continue;
    if (a.score == null) continue;
    if (a.score >= 0.9) continue;
    const count = Array.isArray(a.details?.items) ? a.details!.items!.length : undefined;
    issues.push({
      id: spec.id,
      group: spec.group,
      priority: toPriority(a.score),
      title: a.title ?? spec.id,
      element: spec.element,
      count,
      displayValue: a.displayValue,
    });
  }
  // Sort: high-priority first, then by group for readability.
  const priorityRank: Record<Priority, number> = { high: 0, medium: 1, low: 2 };
  const groupRank: Record<IssueGroup, number> = {
    "on-page-seo": 0,
    "technical-seo": 1,
    performance: 2,
  };
  issues.sort((a, b) => {
    const p = priorityRank[a.priority] - priorityRank[b.priority];
    if (p !== 0) return p;
    return groupRank[a.group] - groupRank[b.group];
  });

  return {
    url,
    finalUrl: lh.finalDisplayedUrl ?? lh.finalUrl ?? url,
    strategy,
    fetchedAt: lh.fetchTime ?? new Date().toISOString(),
    scores,
    vitals,
    opportunities,
    issues,
  };
}
