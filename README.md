# Site Audit AI

Generates a grounded, actionable web performance + SEO audit from any public URL. Built for a non-technical sales workflow: paste a URL, get a structured report tied to the site's real Lighthouse metrics, with no invented numbers.

The full pipeline runs on free-tier / self-hosted infrastructure — zero variable cost per audit.

## How it works

```
 ┌────────────┐    ┌──────────────────┐    ┌──────────────────┐    ┌─────────────┐
 │  Next.js   │──▶ │  PageSpeed API   │──▶ │  Ollama (local)  │──▶ │  Structured │
 │  frontend  │    │  (Lighthouse)    │    │  LLM + schema    │    │  JSON + PDF │
 └────────────┘    └──────────────────┘    └──────────────────┘    └─────────────┘
       │                                            │
       │  1. POST /api/metrics  (fast, ~2-4s)       │
       │  2. POST /api/analyze  (streamed, ~10s)    │
       └────────────────────────────────────────────┘
```

1. **`/api/metrics`** hits Google PageSpeed Insights v5 and extracts: category scores, core web vitals (LCP / CLS / TBT / FCP / SI), top opportunities sorted by potential savings, and a grouped issues list (on-page SEO / technical SEO / performance) built from every Lighthouse audit that did not pass.
2. **`/api/analyze`** streams those raw metrics to a self-hosted Ollama model, grammar-constrained by a JSON Schema, and returns a summary + 5–7 prioritized recommendations.
3. **`/api/warmup`** is called on page mount to pre-load the model into VRAM so the first real audit doesn't wait for a cold start.

Splitting the pipeline keeps each serverless function under Vercel's 60 s Hobby-tier limit while still letting the UI render PageSpeed scores before the LLM finishes thinking.

## Stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16 (App Router) + React 19 + TypeScript |
| Styling | Tailwind 4 |
| Metrics | Google PageSpeed Insights API v5 (free tier) |
| LLM runtime | [Ollama](https://ollama.com) on a home Ubuntu server |
| LLM exposure | Tailscale Funnel (HTTPS, free, no domain required) |
| Hosting | Vercel Hobby (free, 60 s function timeout, native Node runtime) |
| PDF export | `@react-pdf/renderer` (client-side render, downloadable blob) |

## LLM decisions

### Why self-hosted instead of a hosted API

Paid APIs would give faster inference but a per-audit cost. For a sales-team tool that will run constantly, a self-hosted home server with Tailscale Funnel gives HTTPS access, zero per-call cost, and full data control. Quality at that cost bracket is what the model selection had to protect.

### Model selection

Three open models were benchmarked on the same Lighthouse payload (3 runs each, warm, with a JSON Schema enforcing the response shape). Script: [`scripts/bench-models.mjs`](scripts/bench-models.mjs).

| Model | Avg warm latency | Recommendations | Grounding (mentions of real input metrics) | Fits 100% in 6 GB VRAM |
|---|---|---|---|---|
| `gemma3:1b` | ~3 s | 5 | weak (3.7) | yes |
| **`gemma3:4b`** ← chosen | **~10 s** | **6–7** | **solid (5.7)** | **yes** |
| `gemma4:e2b` (Gemma3n e2b) | ~29 s | 6 | excellent (8.0) | no — 1 layer on CPU |

`gemma3:4b` hit the sweet spot: roughly 3× faster than the larger Gemma3n-e2b while still producing recommendations that reference the actual numbers from the input (LCP, savings in ms, opportunity IDs). The 1 B model was fast but drifted into generic "optimize images" boilerplate, which is exactly what the sales team cannot use.

### Structured output: schema, not `format:"json"`

Ollama supports two JSON-output modes:

- `format: "json"` — the decoder only has to emit syntactically valid JSON. Smaller models exploit this by emitting `{}` and stopping.
- `format: <JSON Schema object>` — the decoder is grammar-constrained to the shape (required fields, enums, array bounds).

Early runs with `gemma3:4b` and the string mode returned `{}` 3/3 times. Switching to a full JSON Schema (required `summary` + `recommendations[5..7]`, enum-constrained `priority` and `category`) produced well-formed output on every run. See [`lib/ollama.ts`](lib/ollama.ts) for the schema and streaming wrapper.

### Prompt grounding

The system prompt (`lib/prompts.ts`) enforces three things the sales use-case depends on:

1. **No invented metrics** — recommendations must reference the specific numbers passed in.
2. **Business impact first, then action** — the audience is non-technical.
3. **Priority tiers with concrete thresholds** — `high` = >1 s LCP/TBT savings or failing category; `medium` = 200 ms–1 s savings; `low` = polish.

Temperature is kept at 0.3 for stable, near-deterministic output across re-runs of the same URL.

### Keeping the model warm

A cold load on `gemma3:4b` costs ~3 s of extra latency. The frontend fires `/api/warmup` on mount (empty prompt, `keep_alive: 30m`) so the first real audit always hits a warm model. Every analyze call also passes `keep_alive`, refreshing the TTL.

## Running locally

Requirements: Node 20+, access to an Ollama server running `gemma3:4b`, a PageSpeed Insights API key (free — [register here](https://developers.google.com/speed/docs/insights/v5/get-started)).

```bash
# 1. Install
npm install

# 2. Configure — copy and fill in
cp .env.local.example .env.local
# OLLAMA_URL=https://<your-ollama-host>
# OLLAMA_MODEL=gemma3:4b
# PAGESPEED_API_KEY=<your-key>

# 3. Smoke test the LLM end-to-end
node --env-file=.env.local scripts/test-ollama.mjs

# 4. Dev server
npm run dev
# open http://localhost:3000
```

### Re-running the model benchmark

```bash
node --env-file=.env.local scripts/bench-models.mjs
```

This pulls three models across three warm runs each, then prints a summary table with latency, JSON validity, recommendation count, and grounding score (a heuristic counting mentions of specific input numbers and opportunity IDs in the output).

## Project layout

```
app/
  api/
    metrics/           # PageSpeed fetch + parse (scores, vitals, opportunities, issues)
    analyze/           # LLM streaming proxy (NDJSON events)
    warmup/            # fire-and-forget model preload
  page.tsx             # full UI: form, live status, score grid, issues table, recs
  layout.tsx           # root layout + metadata
  globals.css          # monochrome B1 design tokens + typography utilities
lib/
  pagespeed.ts         # PageSpeed Insights v5 wrapper + issue extraction
  ollama.ts            # Ollama chat client, schema, streaming, parsing
  prompts.ts           # system prompt + grounded user prompt builder
  incremental-parser.ts# incremental JSON parser (stream summary + recs as they arrive)
  pdf-document.tsx     # @react-pdf monochrome audit document
types/
  audit.ts             # shared types (metrics, issues, AI analysis, audit result)
scripts/
  test-ollama.mjs      # single-shot smoke test
  bench-models.mjs     # multi-model benchmark
```

## Deploying to Vercel

The project runs on Vercel Hobby out of the box — no `vercel.json`, no runtime overrides, no edge-compat shims.

1. Push the repo to GitHub.
2. Import it at [vercel.com/new](https://vercel.com/new). Framework preset auto-detects as Next.js.
3. Add the three environment variables under **Settings → Environment Variables**:
   - `OLLAMA_URL` — your Tailscale Funnel URL, e.g. `https://nitbox-server.<tailnet>.ts.net`
   - `OLLAMA_MODEL` — `gemma3:4b`
   - `PAGESPEED_API_KEY` — your Google PSI key
4. Deploy. The `/api/*` routes run on the Node.js serverless runtime with `maxDuration = 60` (set in each route file), which fits inside Hobby tier.

Because Ollama lives on a home server exposed via Tailscale Funnel, the Vercel function reaches it over the public internet — no Vercel-side Tailscale is needed.

## Roadmap

- Historical audit storage (Postgres on the same home server)
- Per-IP rate limiting on `/api/metrics` before going fully public
- Competitor-comparison mode (side-by-side audits of 2-3 URLs)
