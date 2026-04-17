// Benchmark: run the same audit prompt across multiple models, multiple runs each.
// Reports: latency, JSON validity, rec count, rec grounding (mentions of specific input data).
// Run: node --env-file=.env.local scripts/bench-models.mjs

const SYSTEM_PROMPT = `You are a senior web performance and SEO consultant. Given raw Lighthouse metrics for a single URL, you write a concise executive summary and actionable recommendations.

Rules:
- Output MUST be valid JSON that matches the schema. No prose outside the JSON.
- Write for a non-technical stakeholder: clear business impact first, then the action.
- Each recommendation title must be under 10 words.
- Each description must be 1-3 sentences, concrete, and reference the specific metric or opportunity when relevant.
- Prioritize: "high" = likely lifts a failing category or >1s of LCP/TBT savings. "medium" = 200ms-1s savings or accessibility/SEO issues with real user impact. "low" = polish.
- Produce between 5 and 7 recommendations, ordered by priority (high first).
- Never invent metrics that are not in the input.`;

const INPUT = {
  url: "https://vercel.com",
  strategy: "mobile",
  scores: { performance: 51, seo: 92, accessibility: 85, "best-practices": 96 },
  core_web_vitals: [
    { id: "largest-contentful-paint", display_value: "12.2 s", rating: "poor" },
    { id: "cumulative-layout-shift", display_value: "0.001", rating: "good" },
    { id: "total-blocking-time", display_value: "740 ms", rating: "poor" },
    { id: "first-contentful-paint", display_value: "2.0 s", rating: "needs-improvement" },
    { id: "speed-index", display_value: "5.5 s", rating: "needs-improvement" },
  ],
  top_opportunities: [
    { id: "unused-javascript", title: "Reduce unused JavaScript", potential_savings_ms: 3750, display_value: "Est savings of 880 KiB" },
    { id: "unused-css-rules", title: "Reduce unused CSS", potential_savings_ms: 600, display_value: "Est savings of 102 KiB" },
  ],
};

const USER_PROMPT = `Audit input (JSON):
\`\`\`json
${JSON.stringify(INPUT, null, 2)}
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

// Heuristic grounding signals: mentions of specific numbers from the input.
const GROUNDING_TOKENS = [
  "12.2", "740", "880", "3750", "3.75", "unused javascript", "unused css",
  "render-blocking", "lcp", "tbt", "performance", "51",
];

function scoreGrounding(jsonText) {
  const lc = jsonText.toLowerCase();
  let hits = 0;
  for (const t of GROUNDING_TOKENS) if (lc.includes(t.toLowerCase())) hits++;
  return hits;
}

// JSON Schema (not the "json" string) gives Ollama structural grounding that
// smaller models like gemma3:4b need — otherwise they satisfy format:"json" by
// emitting `{}` and calling it a day.
const RESPONSE_SCHEMA = {
  type: "object",
  required: ["summary", "recommendations"],
  properties: {
    summary: { type: "string" },
    recommendations: {
      type: "array",
      minItems: 5,
      maxItems: 7,
      items: {
        type: "object",
        required: ["priority", "title", "description", "category"],
        properties: {
          priority: { type: "string", enum: ["high", "medium", "low"] },
          title: { type: "string" },
          description: { type: "string" },
          category: { type: "string", enum: ["performance", "seo", "accessibility", "best-practices"] },
        },
      },
    },
  },
};

async function runOnce(model) {
  const url = `${process.env.OLLAMA_URL.replace(/\/$/, "")}/api/chat`;
  const t0 = Date.now();
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      stream: false,
      format: RESPONSE_SCHEMA,
      keep_alive: "30m",
      options: { temperature: 0.3, num_ctx: 4096, num_predict: 1024 },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: USER_PROMPT },
      ],
    }),
  });
  const elapsedMs = Date.now() - t0;
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    return { ok: false, error: `HTTP ${res.status}: ${t.slice(0, 200)}`, elapsedMs };
  }
  const data = await res.json();
  if (data.error) return { ok: false, error: data.error, elapsedMs };
  const content = data.message?.content ?? "";
  let parsed = null;
  let parseError = null;
  try {
    parsed = JSON.parse(content);
  } catch (e) {
    const m = content.match(/\{[\s\S]*\}/);
    if (m) {
      try { parsed = JSON.parse(m[0]); } catch (e2) { parseError = e2.message; }
    } else {
      parseError = e.message;
    }
  }
  const recCount = Array.isArray(parsed?.recommendations) ? parsed.recommendations.length : 0;
  const summaryLen = typeof parsed?.summary === "string" ? parsed.summary.length : 0;
  return {
    ok: true,
    elapsedMs,
    rawLen: content.length,
    jsonValid: !parseError && parsed !== null,
    parseError,
    summaryLen,
    recCount,
    grounding: scoreGrounding(content),
    sample: parsed?.recommendations?.[0] ?? null,
    evalCount: data.eval_count ?? null,
    evalDuration: data.eval_duration ?? null,
    loadDuration: data.load_duration ?? null,
  };
}

const MODELS = ["gemma3:1b", "gemma3:4b", "gemma4:e2b"];
const RUNS = 3;

const results = {};
for (const model of MODELS) {
  results[model] = [];
  // One warmup run to amortize cold load, not counted in measurements
  process.stdout.write(`\n[${model}] warmup…`);
  await runOnce(model);
  process.stdout.write(" done\n");
  for (let i = 0; i < RUNS; i++) {
    process.stdout.write(`[${model}] run ${i + 1}/${RUNS}… `);
    const r = await runOnce(model);
    results[model].push(r);
    const tag = r.ok
      ? `${(r.elapsedMs / 1000).toFixed(1)}s json=${r.jsonValid} recs=${r.recCount} ground=${r.grounding}`
      : `FAIL ${r.error}`;
    console.log(tag);
  }
}

console.log("\n\n=== SUMMARY ===");
console.log("model                 | avg_warm(s) | median(s) | json_ok | avg_recs | avg_ground | eval_tok/s");
console.log("----------------------|-------------|-----------|---------|----------|------------|----------");
for (const model of MODELS) {
  const runs = results[model].filter((r) => r.ok);
  if (!runs.length) { console.log(`${model.padEnd(22)}| all failed`); continue; }
  const lat = runs.map((r) => r.elapsedMs).sort((a, b) => a - b);
  const avg = lat.reduce((s, x) => s + x, 0) / lat.length / 1000;
  const median = lat[Math.floor(lat.length / 2)] / 1000;
  const jsonOk = runs.filter((r) => r.jsonValid).length;
  const avgRecs = runs.reduce((s, r) => s + r.recCount, 0) / runs.length;
  const avgGround = runs.reduce((s, r) => s + r.grounding, 0) / runs.length;
  // tokens/sec from Ollama's eval_count/eval_duration (nanoseconds)
  const tps = runs
    .filter((r) => r.evalCount && r.evalDuration)
    .map((r) => r.evalCount / (r.evalDuration / 1e9));
  const avgTps = tps.length ? tps.reduce((s, x) => s + x, 0) / tps.length : 0;
  console.log(
    `${model.padEnd(22)}| ${avg.toFixed(1).padStart(11)} | ${median.toFixed(1).padStart(9)} | ${String(jsonOk + "/" + runs.length).padStart(7)} | ${avgRecs.toFixed(1).padStart(8)} | ${avgGround.toFixed(1).padStart(10)} | ${avgTps.toFixed(1).padStart(8)}`,
  );
}

console.log("\n=== SAMPLE FIRST REC PER MODEL ===");
for (const model of MODELS) {
  const first = results[model].find((r) => r.ok && r.sample);
  if (first) {
    console.log(`\n[${model}]`);
    console.log(JSON.stringify(first.sample, null, 2));
  }
}
