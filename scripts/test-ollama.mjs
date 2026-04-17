// Quick smoke test: calls Ollama directly with a prompt shaped like our app would build.
// Run: node --env-file=.env.local scripts/test-ollama.mjs
const systemPrompt = `You are a senior web performance and SEO consultant. Given raw Lighthouse metrics, write a concise summary and 5-7 recommendations.

Output MUST be valid JSON with this shape:
{
  "summary": "2-sentence overview",
  "recommendations": [
    { "priority": "high"|"medium"|"low", "title": "...", "description": "...", "category": "performance"|"seo"|"accessibility"|"best-practices" }
  ]
}
No prose outside the JSON.`;

const mockInput = {
  url: "https://example.com",
  strategy: "mobile",
  scores: { performance: 62, seo: 91, accessibility: 78, "best-practices": 83 },
  core_web_vitals: [
    { id: "largest-contentful-paint", display_value: "3.8 s", rating: "needs-improvement" },
    { id: "cumulative-layout-shift", display_value: "0.21", rating: "needs-improvement" },
    { id: "total-blocking-time", display_value: "620 ms", rating: "poor" },
  ],
  top_opportunities: [
    { id: "render-blocking-resources", title: "Eliminate render-blocking resources", potential_savings_ms: 1200 },
    { id: "unused-javascript", title: "Reduce unused JavaScript", potential_savings_ms: 800 },
    { id: "uses-optimized-images", title: "Efficiently encode images", potential_savings_ms: 450 },
  ],
};

const userPrompt = `Audit input:\n\`\`\`json\n${JSON.stringify(mockInput, null, 2)}\n\`\`\`\n\nReturn JSON per schema.`;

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

const url = `${process.env.OLLAMA_URL.replace(/\/$/, "")}/api/chat`;
const t0 = Date.now();
const res = await fetch(url, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    model: process.env.OLLAMA_MODEL ?? "gemma3:4b",
    stream: false,
    format: RESPONSE_SCHEMA,
    keep_alive: "30m",
    options: { temperature: 0.3, num_ctx: 4096 },
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
  }),
});

const data = await res.json();
if (!res.ok || data.error) {
  console.error("FAILED:", res.status, data.error ?? data);
  process.exit(1);
}
const content = data.message?.content ?? "";
console.log("--- RAW MODEL OUTPUT ---");
console.log(content);
console.log("\n--- PARSED ---");
try {
  console.log(JSON.stringify(JSON.parse(content), null, 2));
} catch {
  console.log("(not JSON-parseable as-is)");
}
console.log(`\nElapsed: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
