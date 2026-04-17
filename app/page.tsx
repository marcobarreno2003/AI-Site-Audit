"use client";

import { useEffect, useRef, useState } from "react";
import type { AiAnalysis, PageSpeedMetrics } from "@/types/audit";
import { parseAnalysis } from "@/lib/ollama";

type Phase = "idle" | "metrics" | "analyzing" | "done" | "error";

// Intentionally minimal styling — this placeholder exists to validate the
// streaming pipeline end-to-end. Real design lands once Marco provides direction.
export default function Home() {
  const [url, setUrl] = useState("https://vercel.com");
  const [strategy, setStrategy] = useState<"mobile" | "desktop">("mobile");
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<PageSpeedMetrics | null>(null);
  const [streamed, setStreamed] = useState("");
  const [analysis, setAnalysis] = useState<AiAnalysis | null>(null);
  const warmed = useRef(false);

  // Warm the LLM on mount so the first audit hits a hot model.
  useEffect(() => {
    if (warmed.current) return;
    warmed.current = true;
    fetch("/api/warmup", { method: "POST" }).catch(() => void 0);
  }, []);

  async function runAudit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMetrics(null);
    setAnalysis(null);
    setStreamed("");
    setPhase("metrics");

    try {
      const mRes = await fetch("/api/metrics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, strategy }),
      });
      const mData = await mRes.json();
      if (!mRes.ok) throw new Error(mData.error ?? "Metrics failed");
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
      let acc = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        acc += chunk;
        setStreamed(acc);
      }
      if (acc.includes("__error__")) {
        throw new Error(acc);
      }
      setAnalysis(parseAnalysis(acc));
      setPhase("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error");
      setPhase("error");
    }
  }

  return (
    <main className="mx-auto max-w-3xl p-8 font-mono text-sm">
      <h1 className="mb-4 text-xl font-semibold">Site Audit AI — pipeline test</h1>

      <form onSubmit={runAudit} className="mb-6 flex flex-col gap-3">
        <input
          className="border px-3 py-2"
          type="text"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://example.com"
          required
        />
        <div className="flex gap-4">
          <label>
            <input
              type="radio"
              name="strategy"
              value="mobile"
              checked={strategy === "mobile"}
              onChange={() => setStrategy("mobile")}
            />{" "}
            mobile
          </label>
          <label>
            <input
              type="radio"
              name="strategy"
              value="desktop"
              checked={strategy === "desktop"}
              onChange={() => setStrategy("desktop")}
            />{" "}
            desktop
          </label>
        </div>
        <button
          type="submit"
          disabled={phase === "metrics" || phase === "analyzing"}
          className="border bg-black px-4 py-2 text-white disabled:opacity-50"
        >
          {phase === "metrics"
            ? "Fetching PageSpeed…"
            : phase === "analyzing"
              ? "LLM analyzing…"
              : "Run audit"}
        </button>
      </form>

      {error && <pre className="mb-4 whitespace-pre-wrap text-red-600">{error}</pre>}

      {metrics && (
        <section className="mb-6">
          <h2 className="mb-2 font-semibold">Scores</h2>
          <pre className="whitespace-pre-wrap">{JSON.stringify(metrics.scores, null, 2)}</pre>
          <details className="mt-2">
            <summary className="cursor-pointer text-xs opacity-70">raw metrics</summary>
            <pre className="whitespace-pre-wrap break-words text-xs">{JSON.stringify(metrics, null, 2)}</pre>
          </details>
        </section>
      )}

      {(phase === "analyzing" || streamed) && (
        <section className="mb-6">
          <h2 className="mb-2 font-semibold">AI analysis {phase === "analyzing" && "(streaming…)"}</h2>
          <pre className="whitespace-pre-wrap break-words rounded border bg-zinc-50 p-3 text-xs dark:bg-zinc-900">
            {streamed || "…"}
          </pre>
        </section>
      )}

      {analysis && (
        <section>
          <h2 className="mb-2 font-semibold">Parsed</h2>
          <pre className="whitespace-pre-wrap break-words text-xs">{JSON.stringify(analysis, null, 2)}</pre>
        </section>
      )}
    </main>
  );
}
