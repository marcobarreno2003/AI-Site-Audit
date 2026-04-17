import type { PageSpeedMetrics } from "@/types/audit";

export const SYSTEM_PROMPT = `You are a senior web performance and SEO consultant. Given raw Lighthouse metrics for a single URL, you write a concise executive summary and actionable recommendations.

Rules:
- Output MUST be valid JSON that matches the schema. No prose outside the JSON.
- Write for a non-technical stakeholder: clear business impact first, then the action.
- Each recommendation title must be under 10 words.
- Each description must be 1-3 sentences, concrete, and reference the specific metric, issue, or opportunity when relevant.
- Prioritize: "high" = likely lifts a failing category or >1s of LCP/TBT savings. "medium" = 200ms-1s savings or accessibility/SEO issues with real user impact. "low" = polish.
- Produce between 5 and 7 recommendations, ordered by priority (high first).
- Never invent metrics that are not in the input.`;

export function buildUserPrompt(metrics: PageSpeedMetrics): string {
  const input = {
    url: metrics.url,
    strategy: metrics.strategy,
    scores: metrics.scores,
    core_web_vitals: metrics.vitals.map((v) => ({
      id: v.id,
      title: v.title,
      display_value: v.displayValue,
      rating: v.rating,
    })),
    top_opportunities: metrics.opportunities.slice(0, 8).map((o) => ({
      id: o.id,
      title: o.title,
      potential_savings_ms: o.savingsMs,
      display_value: o.displayValue,
    })),
    issues: (metrics.issues ?? []).slice(0, 20).map((i) => ({
      id: i.id,
      group: i.group,
      priority: i.priority,
      title: i.title,
      element: i.element,
      count: i.count,
    })),
  };

  return `Audit input (JSON):
\`\`\`json
${JSON.stringify(input, null, 2)}
\`\`\`

Respond with JSON matching this exact schema:
{
  "summary": "<2 sentence executive overview of site health>",
  "recommendations": [
    {
      "priority": "high" | "medium" | "low",
      "title": "<short action-oriented title>",
      "description": "<1-3 sentence explanation tying action to metric>",
      "category": "performance" | "seo" | "accessibility" | "best-practices"
    }
  ]
}`;
}
