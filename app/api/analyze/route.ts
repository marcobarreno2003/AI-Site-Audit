import { streamAnalysis } from "@/lib/ollama";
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
  const ollamaUrl = process.env.OLLAMA_URL;
  const model = process.env.OLLAMA_MODEL ?? "qwen2.5:1.5b";
  if (!ollamaUrl) {
    return new Response(JSON.stringify({ error: "Server misconfigured: OLLAMA_URL not set" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const chunk of streamAnalysis(metrics, { baseUrl: ollamaUrl, model })) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown error";
        controller.enqueue(encoder.encode(`\n{"__error__": ${JSON.stringify(message)}}\n`));
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
      "X-Model": model,
    },
  });
}
