"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AiAnalysis,
  Category,
  CoreVital,
  IssueGroup,
  IssueItem,
  PageSpeedMetrics,
  Priority,
  Recommendation,
} from "@/types/audit";

type Phase = "idle" | "scanning" | "analyzing" | "done" | "error";

type AnalysisEvent =
  | { type: "summary"; summary: string }
  | { type: "recommendation"; index: number; rec: Recommendation }
  | { type: "done"; full: AiAnalysis }
  | { type: "error"; message: string };

const SCANNING_COPY = [
  "Loading page in headless Chrome",
  "Measuring LCP, CLS, TBT",
  "Evaluating accessibility tree",
  "Checking SEO signals",
  "Collecting Lighthouse audits",
];

const ANALYZING_COPY = [
  "Reviewing top opportunities",
  "Correlating metrics to business impact",
  "Prioritizing by potential savings",
  "Drafting recommendations",
];

const CATEGORY_LABELS: Record<Category, string> = {
  performance: "PERF",
  seo: "SEO",
  accessibility: "A11Y",
  "best-practices": "BEST",
};

const CATEGORY_FULL: Record<Category, string> = {
  performance: "Performance",
  seo: "SEO",
  accessibility: "Accessibility",
  "best-practices": "Best practices",
};

const PRIORITY_LABELS: Record<Priority, string> = {
  high: "HIGH",
  medium: "MED",
  low: "LOW",
};

function ratingForScore(score: number): "good" | "needs-improvement" | "poor" {
  if (score >= 90) return "good";
  if (score >= 50) return "needs-improvement";
  return "poor";
}

function ratingLabel(r: "good" | "needs-improvement" | "poor"): string {
  return r === "good" ? "GOOD" : r === "needs-improvement" ? "NEEDS WORK" : "POOR";
}

function ratingColorVar(r: "good" | "needs-improvement" | "poor"): string {
  return r === "good" ? "var(--good)" : r === "needs-improvement" ? "var(--warn)" : "var(--poor)";
}

function useCountUp(target: number | null, duration = 520): number {
  const [val, setVal] = useState(0);
  useEffect(() => {
    if (target === null) return;
    let raf = 0;
    const start = performance.now();
    const ease = (t: number) => 1 - Math.pow(1 - t, 3);
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      setVal(Math.round(target * ease(t)));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return target === null ? 0 : val;
}

function useRotatingCopy(copy: string[], active: boolean, intervalMs = 2400): string {
  const [idx, setIdx] = useState(0);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setIdx((i) => (i + 1) % copy.length), intervalMs);
    return () => clearInterval(t);
  }, [active, copy, intervalMs]);
  return active ? (copy[idx] ?? copy[0] ?? "") : (copy[0] ?? "");
}

// Ticks seconds up while `active` is true, relative to when the effect
// started. Returns 0 when inactive, so callers read a fresh counter per phase.
function useElapsedSeconds(active: boolean, key: string | number): number {
  const [s, setS] = useState(0);
  useEffect(() => {
    if (!active) return;
    const start = performance.now();
    const t = setInterval(() => {
      setS(Math.floor((performance.now() - start) / 1000));
    }, 200);
    return () => clearInterval(t);
  }, [active, key]);
  return active ? s : 0;
}

export default function Home() {
  const [url, setUrl] = useState("https://vercel.com");
  const [strategy, setStrategy] = useState<"mobile" | "desktop">("mobile");
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<{ message: string; hint?: string } | null>(null);
  const [metrics, setMetrics] = useState<PageSpeedMetrics | null>(null);
  const [summary, setSummary] = useState<string>("");
  const [recs, setRecs] = useState<Recommendation[]>([]);
  const [auditedAt, setAuditedAt] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const warmed = useRef(false);
  const reportRef = useRef<HTMLDivElement>(null);

  // Warm the LLM on mount so the first audit hits a hot model.
  useEffect(() => {
    if (warmed.current) return;
    warmed.current = true;
    fetch("/api/warmup", { method: "POST" }).catch(() => void 0);
  }, []);

  const displayDomain = useMemo(() => {
    try {
      return new URL(url).host.replace(/^www\./, "");
    } catch {
      return url;
    }
  }, [url]);

  const scanningCopy = useRotatingCopy(SCANNING_COPY, phase === "scanning");
  const analyzingCopy = useRotatingCopy(ANALYZING_COPY, phase === "analyzing" && recs.length === 0);
  const scanSeconds = useElapsedSeconds(phase === "scanning", "scan");
  const analyzeSeconds = useElapsedSeconds(phase === "analyzing", "analyze");

  const runAudit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setError(null);
      setMetrics(null);
      setSummary("");
      setRecs([]);
      setAuditedAt(null);
      setPhase("scanning");

      window.requestAnimationFrame(() => {
        reportRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      });

      try {
        const mRes = await fetch("/api/metrics", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url, strategy }),
        });
        const mData = await mRes.json();
        if (!mRes.ok) {
          // Surface the structured error (message + optional hint) from
          // /api/metrics so the UI can render plain language, not a stack.
          setError({ message: mData.error ?? "Audit failed", hint: mData.hint });
          setPhase("error");
          return;
        }
        setMetrics(mData.metrics);
        setPhase("analyzing");

        const aRes = await fetch("/api/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ metrics: mData.metrics }),
        });
        if (!aRes.ok || !aRes.body) {
          const t = await aRes.text().catch(() => "");
          throw new Error(`Analyze failed: ${t.slice(0, 200)}`);
        }

        const reader = aRes.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let gotDone = false;
        while (!gotDone) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let nl: number;
          while ((nl = buffer.indexOf("\n")) !== -1) {
            const line = buffer.slice(0, nl).trim();
            buffer = buffer.slice(nl + 1);
            if (!line) continue;
            let ev: AnalysisEvent;
            try {
              ev = JSON.parse(line) as AnalysisEvent;
            } catch {
              continue;
            }
            if (ev.type === "summary") {
              setSummary(ev.summary);
            } else if (ev.type === "recommendation") {
              setRecs((prev) =>
                prev.some((_, i) => i === ev.index) ? prev : [...prev, ev.rec],
              );
            } else if (ev.type === "done") {
              setSummary(ev.full.summary || "");
              setRecs(ev.full.recommendations);
              gotDone = true;
            } else if (ev.type === "error") {
              throw new Error(ev.message);
            }
          }
        }
        setAuditedAt(new Date().toISOString());
        setPhase("done");
      } catch (err) {
        setError({ message: err instanceof Error ? err.message : "Unknown error" });
        setPhase("error");
      }
    },
    [url, strategy],
  );

  const downloadPdf = useCallback(async () => {
    if (!metrics || pdfBusy) return;
    setPdfBusy(true);
    try {
      const [{ pdf }, { AuditPdfDocument }] = await Promise.all([
        import("@react-pdf/renderer"),
        import("@/lib/pdf-document"),
      ]);
      const blob = await pdf(
        <AuditPdfDocument
          metrics={metrics}
          summary={summary}
          recommendations={recs}
        />,
      ).toBlob();
      const dateStr = new Date().toISOString().slice(0, 10);
      const a = document.createElement("a");
      const objUrl = URL.createObjectURL(blob);
      a.href = objUrl;
      a.download = `${displayDomain}-audit-${dateStr}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);
    } catch (err) {
      setError({ message: err instanceof Error ? err.message : "PDF generation failed" });
    } finally {
      setPdfBusy(false);
    }
  }, [metrics, recs, summary, displayDomain, pdfBusy]);

  return (
    <>
      <TopBar phase={phase} domain={displayDomain} />

      <main className="px-6 pb-32 pt-[72px] sm:px-10 lg:px-16">
        <Header
          url={url}
          setUrl={setUrl}
          strategy={strategy}
          setStrategy={setStrategy}
          phase={phase}
          onSubmit={runAudit}
        />

        {error && (
          <div
            className="mx-auto mt-8 max-w-[1240px] bg-[color:var(--paper)] px-5 py-4"
            style={{
              borderStyle: "solid",
              borderColor: "var(--poor)",
              borderTopWidth: 1,
              borderRightWidth: 1,
              borderBottomWidth: 1,
              borderLeftWidth: 3,
            }}
          >
            <span className="label-ink" style={{ color: "var(--poor)" }}>
              AUDIT FAILED
            </span>
            <p className="mt-2 text-[14px] leading-snug text-[color:var(--ink)]">
              {error.message}
            </p>
            {error.hint && (
              <p className="mt-1 text-[13px] leading-snug text-[color:var(--muted)]">
                {error.hint}
              </p>
            )}
          </div>
        )}

        <div ref={reportRef} />

        {phase !== "idle" && phase !== "error" && (
          <Report
            metrics={metrics}
            summary={summary}
            recs={recs}
            phase={phase}
            strategy={strategy}
            scanningCopy={scanningCopy}
            analyzingCopy={analyzingCopy}
            scanSeconds={scanSeconds}
            analyzeSeconds={analyzeSeconds}
            domain={displayDomain}
            auditedAt={auditedAt}
            onDownloadPdf={downloadPdf}
            pdfBusy={pdfBusy}
          />
        )}
      </main>

      <Footer />
    </>
  );
}

/* -------------------------------------------------------------------------- */
/*  Spinner — rotating SVG arc, used in the live status strip                 */
/* -------------------------------------------------------------------------- */

function Spinner({ size = 14, color = "var(--ink)" }: { size?: number; color?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden
      style={{ animation: "spin 0.9s linear infinite", display: "block" }}
    >
      <circle
        cx="8"
        cy="8"
        r="6"
        fill="none"
        stroke={color}
        strokeOpacity="0.15"
        strokeWidth="2"
      />
      <path
        d="M14 8a6 6 0 0 0-6-6"
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="square"
      />
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/*  Top bar — compact, monochrome, with phase tracker                         */
/* -------------------------------------------------------------------------- */

function TopBar({ phase, domain }: { phase: Phase; domain: string }) {
  const steps: { key: Phase; n: string; label: string }[] = [
    { key: "scanning", n: "01", label: "Scan" },
    { key: "analyzing", n: "02", label: "Analyze" },
    { key: "done", n: "03", label: "Report" },
  ];

  const state = (s: Phase): "pending" | "active" | "done" => {
    const order: Phase[] = ["idle", "scanning", "analyzing", "done"];
    const cur = order.indexOf(phase === "error" ? "idle" : phase);
    const this_ = order.indexOf(s);
    if (cur > this_) return "done";
    if (cur === this_) return "active";
    return "pending";
  };

  return (
    <header className="fixed left-0 right-0 top-0 z-50 border-b border-[color:var(--rule)] bg-[color:var(--paper)]/95 backdrop-blur">
      <div className="mx-auto flex max-w-[1240px] items-center gap-6 px-6 py-3 sm:px-10 lg:px-16">
        <div className="flex items-baseline gap-2">
          <span className="label-ink">Site Audit</span>
          <span className="micro text-[color:var(--muted)]">V.01</span>
        </div>

        <div className="ml-auto hidden items-center gap-4 md:flex">
          {steps.map((s, i) => {
            const st = state(s.key);
            return (
              <div key={s.key} className="flex items-center gap-2">
                <StepGlyph state={st} />
                <span
                  className="micro"
                  style={{
                    color:
                      st === "pending"
                        ? "var(--muted-soft)"
                        : "var(--ink)",
                  }}
                >
                  {s.n} · {s.label.toUpperCase()}
                </span>
                {i < steps.length - 1 && (
                  <span
                    aria-hidden
                    className="block h-px w-6 transition-colors duration-500"
                    style={{
                      background: st === "done" ? "var(--ink)" : "var(--rule)",
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>

        <div className="ml-auto md:ml-0">
          <span className="meta">{phase === "idle" ? "—" : domain}</span>
        </div>
      </div>
    </header>
  );
}

function StepGlyph({ state }: { state: "pending" | "active" | "done" }) {
  if (state === "done") {
    return (
      <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden>
        <path
          d="M3 8.5l3.2 3.2L13 5"
          stroke="var(--ink)"
          strokeWidth="2.2"
          fill="none"
          strokeLinecap="square"
        />
      </svg>
    );
  }
  if (state === "active") {
    return (
      <span
        aria-hidden
        className="pulse-dot block h-[8px] w-[8px] rounded-full"
        style={{ background: "var(--ink)" }}
      />
    );
  }
  return (
    <span
      aria-hidden
      className="block h-[8px] w-[8px] rounded-full border"
      style={{ borderColor: "var(--muted-soft)" }}
    />
  );
}

/* -------------------------------------------------------------------------- */
/*  Header — compact title + URL form. No giant hero.                         */
/* -------------------------------------------------------------------------- */

function Header({
  url,
  setUrl,
  strategy,
  setStrategy,
  phase,
  onSubmit,
}: {
  url: string;
  setUrl: (v: string) => void;
  strategy: "mobile" | "desktop";
  setStrategy: (v: "mobile" | "desktop") => void;
  phase: Phase;
  onSubmit: (e: React.FormEvent) => void;
}) {
  const busy = phase === "scanning" || phase === "analyzing";
  const now = useMemo(() => {
    const d = new Date();
    return d.toISOString().slice(0, 10);
  }, []);

  return (
    <section className="mx-auto max-w-[1240px]">
      {/* compact intro */}
      <div className="grid grid-cols-12 gap-6 pt-10 pb-8">
        <div className="col-span-12 md:col-span-8">
          <p className="label mb-3">PERFORMANCE &amp; SEO AUDIT · V.01</p>
          <h1
            className="font-medium"
            style={{
              fontSize: "clamp(26px, 3vw, 34px)",
              lineHeight: 1.15,
              letterSpacing: "-0.02em",
              maxWidth: 640,
            }}
          >
            A grounded, printable performance and SEO report, generated in under a minute.
          </h1>
          <p className="mt-3 text-[14px] text-[color:var(--muted)]" style={{ maxWidth: 560 }}>
            Lighthouse metrics, analyzed by a self-hosted LLM against a strict schema. No
            generic advice — every recommendation is tied to a measured signal.
          </p>
        </div>
        <div className="col-span-12 md:col-span-4 flex flex-col gap-3 md:items-end md:text-right">
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 md:flex md:flex-col md:gap-1">
            <div>
              <p className="label">BUILD</p>
              <p className="meta">0.1.0</p>
            </div>
            <div>
              <p className="label">DATE</p>
              <p className="meta">{now}</p>
            </div>
            <div>
              <p className="label">ENGINE</p>
              <p className="meta">Lighthouse · Gemma 3</p>
            </div>
          </div>
        </div>
      </div>

      <hr className="rule-strong" />

      {/* URL form */}
      <form onSubmit={onSubmit} className="grid grid-cols-12 gap-4 py-6 lg:gap-6">
        <div className="col-span-12 lg:col-span-7">
          <label className="label mb-2 block" htmlFor="url">
            TARGET URL
          </label>
          <input
            id="url"
            className="w-full border-0 border-b border-[color:var(--ink)] bg-transparent pb-2 pt-1 text-[20px] font-medium text-[color:var(--ink)] outline-none placeholder:text-[color:var(--muted-soft)] focus:border-[color:var(--ink)]"
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com"
            required
            disabled={busy}
            style={{ letterSpacing: "-0.01em" }}
          />
        </div>

        <div className="col-span-12 lg:col-span-3">
          <span className="label mb-2 block">STRATEGY</span>
          <div className="grid grid-cols-2 gap-0">
            {(["mobile", "desktop"] as const).map((opt, i) => {
              const active = strategy === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setStrategy(opt)}
                  disabled={busy}
                  aria-pressed={active}
                  className="micro flex items-center justify-center py-[11px] transition-colors disabled:cursor-not-allowed"
                  style={{
                    borderStyle: "solid",
                    borderColor: active ? "var(--ink)" : "var(--rule)",
                    borderTopWidth: 1,
                    borderRightWidth: 1,
                    borderBottomWidth: 1,
                    borderLeftWidth: i === 0 ? 1 : 0,
                    background: active ? "var(--ink)" : "var(--paper)",
                    color: active ? "var(--paper)" : "var(--ink-soft)",
                    letterSpacing: "0.14em",
                    fontWeight: 600,
                    cursor: busy ? "not-allowed" : "pointer",
                  }}
                >
                  {opt.toUpperCase()}
                </button>
              );
            })}
          </div>
        </div>

        <div className="col-span-12 lg:col-span-2 flex items-end">
          <button
            type="submit"
            disabled={busy}
            className="micro w-full py-[11px] transition-all disabled:cursor-not-allowed"
            style={{
              background: busy ? "var(--paper-alt)" : "var(--ink)",
              border: `1px solid ${busy ? "var(--rule)" : "var(--ink)"}`,
              color: busy ? "var(--muted)" : "var(--paper)",
              letterSpacing: "0.16em",
              fontWeight: 700,
              cursor: busy ? "not-allowed" : "pointer",
            }}
          >
            {busy ? "RUNNING" : "RUN AUDIT"}
          </button>
        </div>
      </form>

      <hr className="rule-hair" />
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  Report                                                                     */
/* -------------------------------------------------------------------------- */

function Report({
  metrics,
  summary,
  recs,
  phase,
  strategy,
  scanningCopy,
  analyzingCopy,
  scanSeconds,
  analyzeSeconds,
  domain,
  auditedAt,
  onDownloadPdf,
  pdfBusy,
}: {
  metrics: PageSpeedMetrics | null;
  summary: string;
  recs: Recommendation[];
  phase: Phase;
  strategy: "mobile" | "desktop";
  scanningCopy: string;
  analyzingCopy: string;
  scanSeconds: number;
  analyzeSeconds: number;
  domain: string;
  auditedAt: string | null;
  onDownloadPdf: () => void;
  pdfBusy: boolean;
}) {
  const ts = auditedAt ?? new Date().toISOString();
  const now = new Date(ts);
  const tsStr = now.toISOString().replace("T", " · ").slice(0, 22) + " UTC";

  const categories: Category[] = ["performance", "seo", "accessibility", "best-practices"];

  const analyzingDetail =
    recs.length > 0
      ? `Drafting recommendation ${Math.min(recs.length + 1, 7)} of ~6`
      : analyzingCopy;

  return (
    <section className="mx-auto mt-10 max-w-[1240px]">
      {/* Report header */}
      <div className="grid grid-cols-12 items-end gap-6 pb-3">
        <div className="col-span-12 md:col-span-7">
          <p className="label mb-2">REPORT</p>
          <h2
            className="font-medium"
            style={{
              fontSize: "clamp(22px, 2.6vw, 30px)",
              letterSpacing: "-0.02em",
              lineHeight: 1.1,
            }}
          >
            {domain}
          </h2>
        </div>
        <div className="col-span-4 md:col-span-2">
          <p className="label">STRATEGY</p>
          <p className="meta mt-1">{strategy.toUpperCase()}</p>
        </div>
        <div className="col-span-8 md:col-span-3">
          <p className="label">TIMESTAMP</p>
          <p className="meta mt-1">{tsStr}</p>
        </div>
      </div>

      <hr className="rule-strong" />

      {/* Live status strip — Claude CLI vibe: spinner + phase · Xs + rotating copy */}
      <div className="flex min-h-[40px] flex-wrap items-center gap-3 py-3">
        {phase === "scanning" && (
          <>
            <Spinner />
            <span className="label-ink">SCANNING</span>
            <span className="meta">· {scanSeconds}s</span>
            <span className="text-[13px] text-[color:var(--ink-soft)]">{scanningCopy}</span>
          </>
        )}
        {phase === "analyzing" && (
          <>
            <Spinner />
            <span className="label-ink">ANALYZING</span>
            <span className="meta">· {analyzeSeconds}s</span>
            <span className="text-[13px] text-[color:var(--ink-soft)]">{analyzingDetail}</span>
          </>
        )}
        {phase === "done" && (
          <>
            <span
              aria-hidden
              className="block h-[8px] w-[8px] rounded-full"
              style={{ background: "var(--good)" }}
            />
            <span className="label-ink" style={{ color: "var(--good)" }}>
              AUDIT COMPLETE
            </span>
            <span className="text-[13px] text-[color:var(--muted)]">
              {recs.length} recommendations · Lighthouse + grounded LLM
            </span>
            <button
              type="button"
              onClick={onDownloadPdf}
              disabled={pdfBusy || !metrics}
              className="micro ml-auto flex items-center gap-2 px-4 py-2 transition-colors disabled:cursor-not-allowed"
              style={{
                background: pdfBusy ? "var(--paper-alt)" : "var(--ink)",
                color: pdfBusy ? "var(--muted)" : "var(--paper)",
                border: `1px solid ${pdfBusy ? "var(--rule)" : "var(--ink)"}`,
                letterSpacing: "0.16em",
                fontWeight: 700,
                cursor: pdfBusy ? "wait" : "pointer",
              }}
            >
              {pdfBusy ? (
                <>
                  <Spinner size={12} color="var(--muted)" />
                  BUILDING PDF
                </>
              ) : (
                <>DOWNLOAD PDF ↓</>
              )}
            </button>
          </>
        )}
      </div>

      <hr className="rule-hair" />

      {/* Score grid */}
      <div
        className="grid grid-cols-2 lg:grid-cols-4"
        style={{ borderLeft: "1px solid var(--rule)" }}
      >
        {categories.map((c, i) => {
          // pagespeed.ts already stores scores as 0-100 — use directly.
          const raw = metrics?.scores[c];
          const score = typeof raw === "number" ? raw : null;
          return (
            <ScoreModule
              key={c}
              index={i}
              label={CATEGORY_FULL[c]}
              score={score}
            />
          );
        })}
      </div>

      {/* Core web vitals */}
      <div
        className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5"
        style={{ borderLeft: "1px solid var(--rule)" }}
      >
        {(metrics?.vitals ?? Array.from({ length: 5 }).map(() => null)).map((v, i) => (
          <VitalModule key={i} vital={v as CoreVital | null} />
        ))}
      </div>

      <hr className="rule-hair" />

      {/* Summary block */}
      <div className="grid grid-cols-12 gap-6 py-10">
        <div className="col-span-12 md:col-span-3">
          <p className="label">EXECUTIVE SUMMARY</p>
          <p className="mt-2 text-[11px] leading-relaxed text-[color:var(--muted)]">
            Written by a self-hosted LLM, grounded in the Lighthouse metrics above.
          </p>
        </div>
        <div className="col-span-12 md:col-span-9">
          {summary ? (
            <p
              className="fade-up"
              style={{
                fontSize: "clamp(17px, 1.6vw, 20px)",
                lineHeight: 1.5,
                letterSpacing: "-0.005em",
                color: "var(--ink-soft)",
              }}
            >
              {summary}
            </p>
          ) : (
            <div className="shimmer h-24 w-full" />
          )}
        </div>
      </div>

      <hr className="rule-hair" />

      {/* Issues table — Semrush-style dense list of failing Lighthouse audits */}
      <IssuesTable issues={metrics?.issues ?? null} phase={phase} />

      <hr className="rule-hair" />

      {/* Recommendations */}
      <div className="grid grid-cols-12 gap-6 py-10">
        <div className="col-span-12 md:col-span-3">
          <p className="label">RECOMMENDATIONS</p>
          <p
            className="numeric mt-3"
            style={{
              fontSize: 56,
              color: recs.length > 0 ? "var(--ink)" : "var(--muted-soft)",
            }}
          >
            {String(recs.length).padStart(2, "0")}
          </p>
          <p className="mt-2 text-[11px] leading-relaxed text-[color:var(--muted)]">
            Ordered by priority. High-priority items indicate savings above one second or a
            failing category.
          </p>
        </div>
        <div className="col-span-12 md:col-span-9">
          {recs.length === 0 && phase !== "done" && (
            <div className="space-y-[1px]">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="shimmer h-24 w-full" />
              ))}
            </div>
          )}
          <div>
            {recs.map((r, i) => (
              <RecommendationCard
                key={`${i}-${r.title}`}
                index={i}
                total={recs.length}
                rec={r}
                isFirst={i === 0}
              />
            ))}
          </div>
          {phase === "analyzing" && recs.length > 0 && (
            <div
              className="shimmer h-20 w-full"
              style={{ borderTop: "1px solid var(--rule)" }}
              aria-label="Drafting next recommendation"
            />
          )}
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  Issues table — dense Semrush-style list of failing Lighthouse audits      */
/* -------------------------------------------------------------------------- */

const ISSUE_GROUP_LABELS: Record<IssueGroup, string> = {
  "on-page-seo": "ON-PAGE SEO",
  "technical-seo": "TECHNICAL SEO",
  performance: "PERFORMANCE",
};

function IssuesTable({
  issues,
  phase,
}: {
  issues: IssueItem[] | null;
  phase: Phase;
}) {
  if (!issues && phase !== "done") {
    return (
      <div className="grid grid-cols-12 gap-6 py-10">
        <div className="col-span-12 md:col-span-3">
          <p className="label">ISSUES</p>
          <p className="mt-2 text-[11px] leading-relaxed text-[color:var(--muted)]">
            Grouped findings from every Lighthouse audit that did not pass.
          </p>
        </div>
        <div className="col-span-12 md:col-span-9 space-y-[1px]">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="shimmer h-10 w-full" />
          ))}
        </div>
      </div>
    );
  }

  const list = issues ?? [];
  const highCount = list.filter((i) => i.priority === "high").length;

  // Group while preserving sort order (priority → group) handed by pagespeed.
  const groups: Record<IssueGroup, IssueItem[]> = {
    "on-page-seo": [],
    "technical-seo": [],
    performance: [],
  };
  for (const issue of list) groups[issue.group].push(issue);

  const order: IssueGroup[] = ["on-page-seo", "technical-seo", "performance"];

  return (
    <div className="grid grid-cols-12 gap-6 py-10">
      <div className="col-span-12 md:col-span-3">
        <p className="label">ISSUES</p>
        <p
          className="numeric mt-3"
          style={{
            fontSize: 56,
            color: list.length > 0 ? "var(--ink)" : "var(--muted-soft)",
          }}
        >
          {String(list.length).padStart(2, "0")}
        </p>
        <p className="mt-2 text-[11px] leading-relaxed text-[color:var(--muted)]">
          Extracted from Lighthouse audits. Grouped by area, ordered by priority
          within each group.
        </p>
        {highCount > 0 && (
          <p
            className="micro mt-3"
            style={{ color: "var(--poor)", letterSpacing: "0.14em" }}
          >
            {highCount} HIGH PRIORITY
          </p>
        )}
      </div>

      <div className="col-span-12 md:col-span-9">
        {list.length === 0 ? (
          <div
            className="flex items-center gap-3 border-t border-b border-[color:var(--rule)] py-6"
          >
            <span
              aria-hidden
              className="block h-[8px] w-[8px] rounded-full"
              style={{ background: "var(--good)" }}
            />
            <span className="text-[14px] text-[color:var(--ink-soft)]">
              No failing audits in the tracked set. Site is clean on the issues
              we scan for.
            </span>
          </div>
        ) : (
          order.map((g) => {
            const rows = groups[g];
            if (rows.length === 0) return null;
            return (
              <div key={g} className="mb-6">
                <div
                  className="flex items-baseline justify-between px-1 pb-1"
                  style={{ borderBottom: "1px solid var(--ink)" }}
                >
                  <span className="label-ink">{ISSUE_GROUP_LABELS[g]}</span>
                  <span className="meta">
                    {String(rows.length).padStart(2, "0")} issue
                    {rows.length === 1 ? "" : "s"}
                  </span>
                </div>
                <div>
                  {rows.map((row, i) => (
                    <IssueRow key={`${g}-${row.id}`} row={row} isFirst={i === 0} />
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function IssueRow({ row, isFirst }: { row: IssueItem; isFirst: boolean }) {
  const color =
    row.priority === "high"
      ? "var(--poor)"
      : row.priority === "medium"
        ? "var(--ink)"
        : "var(--muted)";

  return (
    <div
      className="grid grid-cols-12 items-center gap-3 px-1 py-[10px]"
      style={{
        borderTop: isFirst ? "none" : "1px solid var(--rule)",
      }}
    >
      <div className="col-span-2 md:col-span-1">
        <span
          className="micro"
          style={{
            color,
            letterSpacing: "0.14em",
            fontWeight: 700,
          }}
        >
          {row.priority === "high" ? "HIGH" : row.priority === "medium" ? "MED" : "LOW"}
        </span>
      </div>
      <div className="col-span-4 md:col-span-2">
        <span
          className="micro"
          style={{
            fontFamily: "var(--mono)",
            color: "var(--ink-soft)",
            letterSpacing: "0.04em",
            textTransform: "none",
          }}
        >
          {row.element}
        </span>
      </div>
      <div className="col-span-6 md:col-span-8">
        <span
          className="text-[13px] leading-snug"
          style={{ color: "var(--ink)" }}
        >
          {row.title}
        </span>
      </div>
      <div className="col-span-12 md:col-span-1 md:text-right">
        {typeof row.count === "number" && row.count > 0 ? (
          <span className="meta" style={{ color: "var(--muted)" }}>
            ×{row.count}
          </span>
        ) : row.displayValue ? (
          <span
            className="meta"
            style={{ color: "var(--muted)", whiteSpace: "nowrap" }}
          >
            {row.displayValue}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Score module                                                               */
/* -------------------------------------------------------------------------- */

function ScoreModule({
  label,
  score,
  index,
}: {
  label: string;
  score: number | null;
  index: number;
}) {
  const animated = useCountUp(score);
  const rating = score !== null ? ratingForScore(score) : null;

  return (
    <div
      className="flex min-h-[160px] flex-col justify-between p-5"
      style={{
        borderRight: "1px solid var(--rule)",
        borderTop: "1px solid var(--rule)",
        borderBottom: "1px solid var(--rule)",
      }}
    >
      <div className="flex items-center justify-between">
        <span className="label">
          {String(index + 1).padStart(2, "0")} · {label.toUpperCase()}
        </span>
        {rating && (
          <span
            className="micro"
            style={{ color: ratingColorVar(rating), letterSpacing: "0.14em" }}
          >
            {ratingLabel(rating)}
          </span>
        )}
      </div>

      <div className="flex items-end gap-2">
        {score === null ? (
          <div className="shimmer h-16 w-24" />
        ) : (
          <>
            <span
              className="numeric fade-up"
              style={{
                fontSize: 72,
                color: rating ? ratingColorVar(rating) : "var(--ink)",
              }}
            >
              {animated}
            </span>
            <span
              className="label mb-3"
              style={{ fontSize: 10, color: "var(--muted)" }}
            >
              / 100
            </span>
          </>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Core Web Vital module                                                      */
/* -------------------------------------------------------------------------- */

function VitalModule({ vital }: { vital: CoreVital | null }) {
  const code = vital ? shortVitalCode(vital.id) : "—";
  return (
    <div
      className="flex min-h-[92px] flex-col justify-between p-4"
      style={{
        borderRight: "1px solid var(--rule)",
        borderBottom: "1px solid var(--rule)",
      }}
    >
      <span className="label">{code}</span>
      {vital ? (
        <div className="fade-up">
          <p
            className="numeric"
            style={{
              fontSize: 24,
              color: ratingColorVar(vital.rating),
            }}
          >
            {vital.displayValue}
          </p>
          <p
            className="micro mt-1"
            style={{ color: ratingColorVar(vital.rating), letterSpacing: "0.14em" }}
          >
            {ratingLabel(vital.rating)}
          </p>
        </div>
      ) : (
        <div className="shimmer h-8 w-20" />
      )}
    </div>
  );
}

function shortVitalCode(id: string): string {
  const map: Record<string, string> = {
    "largest-contentful-paint": "LCP · LARGEST PAINT",
    "cumulative-layout-shift": "CLS · LAYOUT SHIFT",
    "total-blocking-time": "TBT · BLOCKING TIME",
    "first-contentful-paint": "FCP · FIRST PAINT",
    "speed-index": "SI · SPEED INDEX",
  };
  return map[id] ?? id.toUpperCase();
}

/* -------------------------------------------------------------------------- */
/*  Recommendation card — monochrome, severity tone only on the priority tag */
/* -------------------------------------------------------------------------- */

function RecommendationCard({
  index,
  total,
  rec,
  isFirst,
}: {
  index: number;
  total: number;
  rec: Recommendation;
  isFirst: boolean;
}) {
  const priorityColor =
    rec.priority === "high"
      ? "var(--poor)"
      : rec.priority === "medium"
        ? "var(--ink)"
        : "var(--muted)";

  return (
    <article
      className="fade-up grid grid-cols-12 gap-4 bg-[color:var(--paper)] p-5"
      style={{
        borderTop: isFirst ? "1px solid var(--rule)" : "none",
        borderBottom: "1px solid var(--rule)",
        position: "relative",
        // thick left rail signals severity without decorative color
        borderLeft: `3px solid ${priorityColor}`,
      }}
    >
      <div className="col-span-12 md:col-span-2">
        <p className="numeric" style={{ fontSize: 40, color: "var(--ink)" }}>
          {String(index + 1).padStart(2, "0")}
        </p>
        <p className="label mt-2" style={{ color: priorityColor }}>
          {PRIORITY_LABELS[rec.priority]} PRIORITY
        </p>
        <p className="label mt-1" style={{ color: "var(--ink)" }}>
          {CATEGORY_LABELS[rec.category]}
        </p>
      </div>

      <div className="col-span-12 md:col-span-10">
        <h3
          className="font-medium"
          style={{
            fontSize: "clamp(16px, 1.4vw, 19px)",
            lineHeight: 1.3,
            letterSpacing: "-0.01em",
          }}
        >
          {rec.title}
        </h3>
        <p className="mt-2 text-[14px] leading-relaxed text-[color:var(--ink-soft)]">
          {rec.description}
        </p>
      </div>

      <span className="micro absolute bottom-2 right-3 text-[color:var(--muted-soft)]">
        {String(index + 1).padStart(2, "0")} / {String(total).padStart(2, "0")}
      </span>
    </article>
  );
}

/* -------------------------------------------------------------------------- */
/*  Footer                                                                     */
/* -------------------------------------------------------------------------- */

function Footer() {
  return (
    <footer className="mt-20 border-t border-[color:var(--rule)]">
      <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-4 px-6 py-6 sm:px-10 lg:px-16">
        <div className="flex items-baseline gap-3">
          <span className="label-ink">Site Audit</span>
          <span className="micro text-[color:var(--muted)]">V.01</span>
        </div>
        <div className="flex flex-wrap items-center gap-6">
          <span className="micro text-[color:var(--muted)]">PAGESPEED INSIGHTS</span>
          <span className="micro text-[color:var(--muted)]">OLLAMA · GEMMA 3 · 4B</span>
          <span className="micro text-[color:var(--muted)]">CLOUDFLARE PAGES</span>
        </div>
      </div>
    </footer>
  );
}
