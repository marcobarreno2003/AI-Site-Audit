"use client";

// PDF document for the audit report. Uses @react-pdf/renderer primitives, which
// are NOT the same as DOM elements — <View>, <Text>, StyleSheet.create etc.
// Enterprise-credible monochrome: color is reserved for data severity only.
import {
  Document,
  Page,
  Text,
  View,
  StyleSheet,
} from "@react-pdf/renderer";
import type {
  Category,
  IssueGroup,
  IssueItem,
  PageSpeedMetrics,
  Priority,
  Recommendation,
} from "@/types/audit";

const INK = "#0A0A0A";
const INK_SOFT = "#2A2A2A";
const MUTED = "#707070";
const RULE = "#E5E5E3";
const PAPER = "#FFFFFF";
const GOOD = "#1E5E38";
const WARN = "#A65800";
const POOR = "#A0132A";

const CATEGORY_FULL: Record<Category, string> = {
  performance: "Performance",
  seo: "SEO",
  accessibility: "Accessibility",
  "best-practices": "Best practices",
};

const CATEGORY_SHORT: Record<Category, string> = {
  performance: "PERF",
  seo: "SEO",
  accessibility: "A11Y",
  "best-practices": "BEST",
};

const PRIORITY_LABELS: Record<Priority, string> = {
  high: "HIGH PRIORITY",
  medium: "MEDIUM PRIORITY",
  low: "LOW PRIORITY",
};

function ratingForScore(score: number): "good" | "needs-improvement" | "poor" {
  if (score >= 90) return "good";
  if (score >= 50) return "needs-improvement";
  return "poor";
}
function ratingLabel(r: "good" | "needs-improvement" | "poor") {
  return r === "good" ? "GOOD" : r === "needs-improvement" ? "NEEDS WORK" : "POOR";
}
function ratingColor(r: "good" | "needs-improvement" | "poor") {
  return r === "good" ? GOOD : r === "needs-improvement" ? WARN : POOR;
}
function priorityColor(p: Priority) {
  return p === "high" ? POOR : p === "medium" ? INK : MUTED;
}

const s = StyleSheet.create({
  page: {
    paddingHorizontal: 36,
    paddingVertical: 36,
    fontFamily: "Helvetica",
    color: INK,
    fontSize: 10,
    backgroundColor: PAPER,
    lineHeight: 1.4,
  },
  // --- header strip at the top of every page ---
  topStrip: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderBottomWidth: 0.5,
    borderBottomColor: RULE,
    paddingBottom: 8,
    marginBottom: 18,
  },
  brand: { flexDirection: "row", alignItems: "baseline", gap: 6 },
  brandInk: {
    fontSize: 8,
    fontFamily: "Helvetica-Bold",
    color: INK,
    letterSpacing: 1.2,
  },
  brandMuted: { fontSize: 8, color: MUTED, letterSpacing: 1.2 },
  micro: {
    fontSize: 7,
    letterSpacing: 1.3,
    fontFamily: "Helvetica-Bold",
    color: MUTED,
  },
  microInk: {
    fontSize: 7,
    letterSpacing: 1.3,
    fontFamily: "Helvetica-Bold",
    color: INK,
  },
  label: {
    fontSize: 7,
    letterSpacing: 1.4,
    fontFamily: "Helvetica-Bold",
    color: MUTED,
    textTransform: "uppercase",
  },
  // --- intro block ---
  kicker: {
    fontSize: 8,
    color: MUTED,
    letterSpacing: 1.4,
    fontFamily: "Helvetica-Bold",
    marginBottom: 10,
  },
  title: {
    fontSize: 22,
    fontFamily: "Helvetica-Bold",
    letterSpacing: -0.5,
    lineHeight: 1.15,
    marginBottom: 6,
    maxWidth: 440,
  },
  subtitle: {
    fontSize: 10,
    color: MUTED,
    lineHeight: 1.45,
    maxWidth: 440,
    marginBottom: 18,
  },
  domain: {
    fontSize: 18,
    fontFamily: "Helvetica-Bold",
    letterSpacing: -0.3,
    marginTop: 6,
  },
  meta: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 10,
    marginBottom: 14,
  },
  metaItem: { width: "33%" },
  metaLabel: {
    fontSize: 6.5,
    letterSpacing: 1.3,
    color: MUTED,
    fontFamily: "Helvetica-Bold",
    marginBottom: 2,
  },
  metaValue: {
    fontSize: 10,
    fontFamily: "Helvetica-Bold",
    color: INK,
  },
  ruleStrong: {
    borderBottomWidth: 1,
    borderBottomColor: INK,
    marginVertical: 8,
  },
  hair: {
    borderBottomWidth: 0.5,
    borderBottomColor: RULE,
    marginVertical: 6,
  },
  // --- scores ---
  scoreGrid: {
    flexDirection: "row",
    borderTopWidth: 0.5,
    borderTopColor: RULE,
    borderBottomWidth: 0.5,
    borderBottomColor: RULE,
    marginTop: 10,
  },
  scoreCell: {
    flex: 1,
    padding: 10,
    borderRightWidth: 0.5,
    borderRightColor: RULE,
    minHeight: 92,
    justifyContent: "space-between",
  },
  scoreCellLast: { borderRightWidth: 0 },
  scoreHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  scoreNum: {
    fontSize: 38,
    fontFamily: "Helvetica-Bold",
    letterSpacing: -1.4,
    lineHeight: 1,
    marginTop: 18,
  },
  scoreOf: {
    fontSize: 7,
    color: MUTED,
    marginBottom: 4,
    fontFamily: "Helvetica-Bold",
    letterSpacing: 1.2,
  },
  // --- vitals ---
  vitalGrid: {
    flexDirection: "row",
    borderBottomWidth: 0.5,
    borderBottomColor: RULE,
  },
  vitalCell: {
    flex: 1,
    padding: 8,
    borderRightWidth: 0.5,
    borderRightColor: RULE,
    minHeight: 58,
    justifyContent: "space-between",
  },
  vitalCellLast: { borderRightWidth: 0 },
  vitalNum: {
    fontSize: 16,
    fontFamily: "Helvetica-Bold",
    letterSpacing: -0.4,
    lineHeight: 1,
  },
  // --- summary ---
  summaryBlock: {
    flexDirection: "row",
    gap: 14,
    marginTop: 18,
    marginBottom: 6,
  },
  summarySide: { width: "25%" },
  summaryMain: { width: "75%" },
  summaryText: {
    fontSize: 12,
    letterSpacing: -0.1,
    lineHeight: 1.45,
    color: INK_SOFT,
  },
  // --- recommendations ---
  recsHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    marginTop: 16,
    marginBottom: 6,
  },
  recsCount: {
    fontSize: 28,
    fontFamily: "Helvetica-Bold",
    letterSpacing: -1,
  },
  recCard: {
    flexDirection: "row",
    borderTopWidth: 0.5,
    borderTopColor: RULE,
    padding: 10,
    gap: 10,
  },
  recCardLast: {
    borderBottomWidth: 0.5,
    borderBottomColor: RULE,
  },
  // left rail signals severity without decorative color
  recRail: {
    width: 2,
    backgroundColor: INK,
    marginRight: 8,
  },
  recLeft: { width: "22%" },
  recRight: { width: "74%" },
  recNum: {
    fontSize: 22,
    fontFamily: "Helvetica-Bold",
    letterSpacing: -0.8,
    lineHeight: 1,
    color: INK,
  },
  recTitle: {
    fontSize: 12,
    fontFamily: "Helvetica-Bold",
    letterSpacing: -0.1,
    lineHeight: 1.25,
    marginBottom: 4,
  },
  recDesc: { fontSize: 9.5, color: INK_SOFT, lineHeight: 1.45 },
  // --- issues table ---
  issuesHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    marginTop: 18,
    marginBottom: 6,
  },
  issuesCount: {
    fontSize: 28,
    fontFamily: "Helvetica-Bold",
    letterSpacing: -1,
  },
  groupHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "baseline",
    borderBottomWidth: 1,
    borderBottomColor: INK,
    paddingBottom: 3,
    marginTop: 10,
  },
  issueRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 5,
    borderTopWidth: 0.5,
    borderTopColor: RULE,
  },
  issueRowFirst: { borderTopWidth: 0 },
  issuePrio: {
    width: "10%",
    fontSize: 7,
    fontFamily: "Helvetica-Bold",
    letterSpacing: 1.3,
  },
  issueElement: {
    width: "20%",
    fontSize: 8,
    color: INK_SOFT,
  },
  issueTitle: {
    width: "62%",
    fontSize: 9,
    color: INK,
    lineHeight: 1.3,
  },
  issueMeta: {
    width: "8%",
    fontSize: 7,
    color: MUTED,
    textAlign: "right",
    fontFamily: "Helvetica-Bold",
    letterSpacing: 0.6,
  },
  // --- footer ---
  footer: {
    position: "absolute",
    bottom: 14,
    left: 36,
    right: 36,
    flexDirection: "row",
    justifyContent: "space-between",
    borderTopWidth: 0.5,
    borderTopColor: RULE,
    paddingTop: 6,
  },
});

function TopStrip({ domain }: { domain: string }) {
  return (
    <View style={s.topStrip} fixed>
      <View style={s.brand}>
        <Text style={s.brandInk}>SITE AUDIT</Text>
        <Text style={s.brandMuted}>V.01</Text>
      </View>
      <Text style={s.micro}>{domain.toUpperCase()}</Text>
    </View>
  );
}

function Footer() {
  return (
    <View style={s.footer} fixed>
      <Text style={s.micro}>PAGESPEED INSIGHTS · OLLAMA · GEMMA 3 · 4B</Text>
      <Text
        style={s.micro}
        render={({ pageNumber, totalPages }) =>
          `PAGE ${String(pageNumber).padStart(2, "0")} / ${String(totalPages).padStart(2, "0")}`
        }
      />
    </View>
  );
}

const vitalFull: Record<string, string> = {
  "largest-contentful-paint": "LCP · LARGEST PAINT",
  "cumulative-layout-shift": "CLS · LAYOUT SHIFT",
  "total-blocking-time": "TBT · BLOCKING TIME",
  "first-contentful-paint": "FCP · FIRST PAINT",
  "speed-index": "SI · SPEED INDEX",
};

const ISSUE_GROUP_LABELS: Record<IssueGroup, string> = {
  "on-page-seo": "ON-PAGE SEO",
  "technical-seo": "TECHNICAL SEO",
  performance: "PERFORMANCE",
};

function IssuesSection({ issues }: { issues: IssueItem[] }) {
  const order: IssueGroup[] = ["on-page-seo", "technical-seo", "performance"];
  const groups: Record<IssueGroup, IssueItem[]> = {
    "on-page-seo": [],
    "technical-seo": [],
    performance: [],
  };
  for (const issue of issues) groups[issue.group].push(issue);

  return (
    <>
      {order.map((g) => {
        const rows = groups[g];
        if (rows.length === 0) return null;
        return (
          <View key={g} wrap={false} style={{ marginBottom: 8 }}>
            <View style={s.groupHeader}>
              <Text style={s.microInk}>{ISSUE_GROUP_LABELS[g]}</Text>
              <Text style={s.micro}>
                {String(rows.length).padStart(2, "0")} ISSUE{rows.length === 1 ? "" : "S"}
              </Text>
            </View>
            {rows.map((row, i) => (
              <View
                key={`${g}-${row.id}`}
                style={[s.issueRow, i === 0 ? s.issueRowFirst : {}]}
              >
                <Text
                  style={[
                    s.issuePrio,
                    { color: priorityColor(row.priority) },
                  ]}
                >
                  {row.priority === "high"
                    ? "HIGH"
                    : row.priority === "medium"
                      ? "MED"
                      : "LOW"}
                </Text>
                <Text style={s.issueElement}>{row.element}</Text>
                <Text style={s.issueTitle}>{row.title}</Text>
                <Text style={s.issueMeta}>
                  {typeof row.count === "number" && row.count > 0
                    ? `×${row.count}`
                    : row.displayValue
                      ? row.displayValue
                      : ""}
                </Text>
              </View>
            ))}
          </View>
        );
      })}
    </>
  );
}

export function AuditPdfDocument({
  metrics,
  summary,
  recommendations,
}: {
  metrics: PageSpeedMetrics;
  summary: string;
  recommendations: Recommendation[];
}) {
  const domain = (() => {
    try {
      return new URL(metrics.finalUrl || metrics.url).host.replace(/^www\./, "");
    } catch {
      return metrics.url;
    }
  })();
  const when = new Date(metrics.fetchedAt);
  // ISO = "2026-04-17T07:42:06.123Z" → keep up to the seconds only (19 chars).
  const tsStr = when.toISOString().replace("T", " · ").slice(0, 19) + " UTC";
  const categories: Category[] = ["performance", "seo", "accessibility", "best-practices"];

  return (
    <Document title={`Site Audit · ${domain}`} author="Site Audit">
      <Page size="A4" style={s.page}>
        <TopStrip domain={domain} />

        {/* intro */}
        <Text style={s.kicker}>PERFORMANCE &amp; SEO AUDIT · V.01</Text>
        <Text style={s.title}>
          A grounded performance and SEO report, generated from Lighthouse metrics.
        </Text>
        <Text style={s.subtitle}>
          Every recommendation is tied to a measured signal. No generic advice.
        </Text>

        <View style={s.ruleStrong} />
        <Text style={s.domain}>{domain}</Text>

        {/* meta row */}
        <View style={s.meta}>
          <View style={s.metaItem}>
            <Text style={s.metaLabel}>STRATEGY</Text>
            <Text style={s.metaValue}>{metrics.strategy.toUpperCase()}</Text>
          </View>
          <View style={s.metaItem}>
            <Text style={s.metaLabel}>TIMESTAMP</Text>
            <Text style={s.metaValue}>{tsStr}</Text>
          </View>
          <View style={s.metaItem}>
            <Text style={s.metaLabel}>FINAL URL</Text>
            <Text style={[s.metaValue, { fontFamily: "Helvetica" }]}>
              {metrics.finalUrl}
            </Text>
          </View>
        </View>

        {/* score grid */}
        <View style={s.scoreGrid}>
          {categories.map((c, i) => {
            // pagespeed.ts already stores scores as 0-100 — use directly.
            const score = metrics.scores[c] ?? 0;
            const rating = ratingForScore(score);
            return (
              <View
                key={c}
                style={[s.scoreCell, i === categories.length - 1 ? s.scoreCellLast : {}]}
              >
                <View>
                  <Text style={s.label}>
                    {String(i + 1).padStart(2, "0")} · {CATEGORY_FULL[c].toUpperCase()}
                  </Text>
                </View>
                <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
                  <Text style={[s.scoreNum, { color: ratingColor(rating) }]}>{score}</Text>
                  <Text style={s.scoreOf}>/ 100</Text>
                  <Text
                    style={[
                      s.microInk,
                      { color: ratingColor(rating), marginLeft: "auto", marginBottom: 4 },
                    ]}
                  >
                    {ratingLabel(rating)}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>

        {/* vitals */}
        {metrics.vitals.length > 0 && (
          <View style={s.vitalGrid}>
            {metrics.vitals.slice(0, 5).map((v, i, arr) => (
              <View
                key={v.id}
                style={[s.vitalCell, i === arr.length - 1 ? s.vitalCellLast : {}]}
              >
                <Text style={s.label}>{vitalFull[v.id] ?? v.id.toUpperCase()}</Text>
                <View>
                  <Text style={[s.vitalNum, { color: ratingColor(v.rating) }]}>
                    {v.displayValue}
                  </Text>
                  <Text style={[s.micro, { color: ratingColor(v.rating), marginTop: 2 }]}>
                    {ratingLabel(v.rating)}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        )}

        {/* summary */}
        {summary ? (
          <View style={s.summaryBlock}>
            <View style={s.summarySide}>
              <Text style={s.label}>EXECUTIVE SUMMARY</Text>
              <Text style={[s.micro, { color: MUTED, marginTop: 4, letterSpacing: 0.4 }]}>
                Self-hosted LLM, grounded in the Lighthouse metrics above.
              </Text>
            </View>
            <View style={s.summaryMain}>
              <Text style={s.summaryText}>{summary}</Text>
            </View>
          </View>
        ) : null}

        <View style={s.hair} />

        {/* issues table — grouped list of failing Lighthouse audits */}
        {metrics.issues.length > 0 && (
          <>
            <View style={s.issuesHeader}>
              <View>
                <Text style={s.label}>ISSUES</Text>
                <Text style={[s.micro, { color: MUTED, marginTop: 4, letterSpacing: 0.4 }]}>
                  Every Lighthouse audit that did not pass, grouped by area.
                </Text>
              </View>
              <Text style={s.issuesCount}>
                {String(metrics.issues.length).padStart(2, "0")}
              </Text>
            </View>
            <IssuesSection issues={metrics.issues} />
          </>
        )}

        <View style={s.hair} />

        {/* recommendations header */}
        <View style={s.recsHeader}>
          <View>
            <Text style={s.label}>RECOMMENDATIONS</Text>
            <Text style={[s.micro, { color: MUTED, marginTop: 4, letterSpacing: 0.4 }]}>
              Ordered by priority. High = greater than 1s savings or a failing category.
            </Text>
          </View>
          <Text style={s.recsCount}>
            {String(recommendations.length).padStart(2, "0")}
          </Text>
        </View>

        {/* recommendation cards */}
        {recommendations.map((r, i) => {
          const isLast = i === recommendations.length - 1;
          return (
            <View
              key={i}
              style={[s.recCard, isLast ? s.recCardLast : {}]}
              wrap={false}
            >
              {/* severity rail — color only here */}
              <View style={[s.recRail, { backgroundColor: priorityColor(r.priority) }]} />
              <View style={s.recLeft}>
                <Text style={s.recNum}>
                  {String(i + 1).padStart(2, "0")}
                </Text>
                <Text style={[s.label, { color: priorityColor(r.priority), marginTop: 4 }]}>
                  {PRIORITY_LABELS[r.priority]}
                </Text>
                <Text style={[s.microInk, { marginTop: 2 }]}>
                  {CATEGORY_SHORT[r.category]}
                </Text>
              </View>
              <View style={s.recRight}>
                <Text style={s.recTitle}>{r.title}</Text>
                <Text style={s.recDesc}>{r.description}</Text>
              </View>
            </View>
          );
        })}

        <Footer />
      </Page>
    </Document>
  );
}
