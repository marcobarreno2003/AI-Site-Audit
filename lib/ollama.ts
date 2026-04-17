import type { AiAnalysis, PageSpeedMetrics, Recommendation } from "@/types/audit";
import { SYSTEM_PROMPT, buildUserPrompt } from "@/lib/prompts";
import { IncrementalAnalysisParser } from "@/lib/incremental-parser";

export interface OllamaOptions {
  baseUrl: string;
  model: string;
  signal?: AbortSignal;
  keepAlive?: string; // e.g. "30m" — keeps model hot in VRAM
}

// Full JSON Schema — smaller models (gemma3:4b) satisfy format:"json" by
// emitting a trivial `{}` and calling it a day. Passing a proper schema makes
// Ollama grammar-constrain the decoder to the fields we actually need.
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
          category: {
            type: "string",
            enum: ["performance", "seo", "accessibility", "best-practices"],
          },
        },
      },
    },
  },
} as const;

function buildChatBody(metrics: PageSpeedMetrics, opts: OllamaOptions, stream: boolean) {
  return {
    model: opts.model,
    stream,
    format: RESPONSE_SCHEMA,
    keep_alive: opts.keepAlive ?? "30m",
    options: { temperature: 0.3, num_ctx: 4096, num_predict: 1024 },
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: buildUserPrompt(metrics) },
    ],
  };
}

/**
 * Returns a stream of content deltas from Ollama's /api/chat.
 * Each yielded string is an incremental chunk of assistant text (JSON-formatted
 * because we pass format:"json"). The full concatenated string is valid JSON.
 */
export async function* streamAnalysis(
  metrics: PageSpeedMetrics,
  opts: OllamaOptions,
): AsyncGenerator<string, void, void> {
  const url = `${opts.baseUrl.replace(/\/$/, "")}/api/chat`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildChatBody(metrics, opts, true)),
    signal: opts.signal,
    cache: "no-store",
  });
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => "");
    throw new Error(`Ollama ${res.status}: ${text.slice(0, 300)}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      // Ollama streams NDJSON: one JSON object per line.
      let newlineIdx: number;
      while ((newlineIdx = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newlineIdx).trim();
        buffer = buffer.slice(newlineIdx + 1);
        if (!line) continue;
        let parsed: { message?: { content?: string }; error?: string; done?: boolean };
        try {
          parsed = JSON.parse(line);
        } catch {
          continue;
        }
        if (parsed.error) throw new Error(`Ollama error: ${parsed.error}`);
        const delta = parsed.message?.content;
        if (delta) yield delta;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export function parseAnalysis(fullContent: string): AiAnalysis {
  const trimmed = fullContent.trim();
  if (!trimmed) throw new Error("Empty analysis content");
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/\{[\s\S]*\}/);
    if (!match) throw new Error("LLM did not return valid JSON");
    parsed = JSON.parse(match[0]);
  }
  return normalize(parsed);
}

function normalize(raw: unknown): AiAnalysis {
  if (!raw || typeof raw !== "object") throw new Error("Invalid AI payload");
  const r = raw as Record<string, unknown>;
  const summary = typeof r.summary === "string" ? r.summary : "";
  const list = Array.isArray(r.recommendations) ? r.recommendations : [];
  const recommendations = list
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const x = item as Record<string, unknown>;
      const priority = (["high", "medium", "low"] as const).includes(x.priority as "high")
        ? (x.priority as "high" | "medium" | "low")
        : "medium";
      const category = (["performance", "seo", "accessibility", "best-practices"] as const).includes(
        x.category as "performance",
      )
        ? (x.category as AiAnalysis["recommendations"][number]["category"])
        : "performance";
      return {
        priority,
        category,
        title: typeof x.title === "string" ? x.title : "Untitled",
        description: typeof x.description === "string" ? x.description : "",
      };
    })
    .filter((x): x is AiAnalysis["recommendations"][number] => x !== null)
    .sort((a, b) => rank(a.priority) - rank(b.priority));

  if (!summary && recommendations.length === 0) {
    throw new Error("AI payload had no summary or recommendations");
  }
  return { summary, recommendations };
}

function rank(p: "high" | "medium" | "low"): number {
  return p === "high" ? 0 : p === "medium" ? 1 : 2;
}

/** Non-streaming convenience wrapper used by scripts/tests. */
export async function analyzeMetrics(metrics: PageSpeedMetrics, opts: OllamaOptions): Promise<AiAnalysis> {
  let buf = "";
  for await (const chunk of streamAnalysis(metrics, opts)) buf += chunk;
  return parseAnalysis(buf);
}

/**
 * Typed event stream consumed by the UI. Emits semantic events (summary,
 * recommendation, done) rather than raw text deltas, so the frontend never
 * touches partial JSON.
 */
export type AnalysisEvent =
  | { type: "summary"; summary: string }
  | { type: "recommendation"; index: number; rec: Recommendation }
  | { type: "done"; full: AiAnalysis }
  | { type: "error"; message: string };

export async function* streamAnalysisEvents(
  metrics: PageSpeedMetrics,
  opts: OllamaOptions,
): AsyncGenerator<AnalysisEvent, void, void> {
  const parser = new IncrementalAnalysisParser();
  let fullBuffer = "";
  try {
    for await (const delta of streamAnalysis(metrics, opts)) {
      fullBuffer += delta;
      for (const ev of parser.feed(delta)) {
        yield ev;
      }
    }
    // Final full parse — validates and normalizes the complete payload.
    const full = parseAnalysis(fullBuffer);
    yield { type: "done", full };
  } catch (err) {
    yield { type: "error", message: err instanceof Error ? err.message : "Unknown error" };
  }
}
