import type { Category, CoreVital, Opportunity, PageSpeedMetrics, Rating, Strategy } from "@/types/audit";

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

function toRating(score: number | null | undefined): Rating {
  if (score == null) return "needs-improvement";
  if (score >= 0.9) return "good";
  if (score >= 0.5) return "needs-improvement";
  return "poor";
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
    throw new Error(`PageSpeed API ${res.status}: ${body.slice(0, 300)}`);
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

  return {
    url,
    finalUrl: lh.finalDisplayedUrl ?? lh.finalUrl ?? url,
    strategy,
    fetchedAt: lh.fetchTime ?? new Date().toISOString(),
    scores,
    vitals,
    opportunities,
  };
}
