import { streamAnalysisEvents } from "@/lib/ollama";
import type { PageSpeedMetrics } from "@/types/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  let payload: { metrics?: PageSpeedMetrics };
  try {
    payload = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  const metrics = payload.metrics;
  if (!metrics || typeof metrics !== "object" || !metrics.scores) {
    return new Response(JSON.stringify({ error: "Missing or invalid metrics" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  // Defensive caps: the client reposts whatever it got from /api/metrics, but a
  // hand-crafted request could flood the prompt with thousands of items and tie
  // up the home-server LLM. Truncate before we build the prompt.
  metrics.issues = Array.isArray(metrics.issues) ? metrics.issues.slice(0, 50) : [];
  metrics.opportunities = Array.isArray(metrics.opportunities)
    ? metrics.opportunities.slice(0, 20)
    : [];
  metrics.vitals = Array.isArray(metrics.vitals) ? metrics.vitals.slice(0, 10) : [];

  const ollamaUrl = process.env.OLLAMA_URL;
  const model = process.env.OLLAMA_MODEL ?? "gemma3:4b";
  if (!ollamaUrl) {
    return new Response(JSON.stringify({ error: "Server misconfigured: OLLAMA_URL not set" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  const encoder = new TextEncoder();
  // NDJSON event stream. Each line is a JSON-encoded AnalysisEvent so the
  // client can render summary + recommendations progressively without ever
  // parsing partial model JSON itself.
  const stream = new ReadableStream({
    async start(controller) {
      try {
        // Forward req.signal so a client disconnect cancels the Ollama fetch
        // instead of letting it generate 1k+ tokens into the void.
        for await (const ev of streamAnalysisEvents(metrics, {
          baseUrl: ollamaUrl,
          model,
          signal: req.signal,
        })) {
          controller.enqueue(encoder.encode(JSON.stringify(ev) + "\n"));
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown error";
        controller.enqueue(encoder.encode(JSON.stringify({ type: "error", message }) + "\n"));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
      "X-Model": model,
    },
  });
}
