import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// Fire-and-forget ping that asks Ollama to keep the model loaded in VRAM.
// Called by the client on page mount so the first real audit hits a warm model.
export async function POST() {
  const ollamaUrl = process.env.OLLAMA_URL;
  // Must match /api/analyze default or we prime the wrong model.
  const model = process.env.OLLAMA_MODEL ?? "gemma3:4b";
  if (!ollamaUrl) return NextResponse.json({ ok: false, error: "OLLAMA_URL not set" }, { status: 500 });

  try {
    const res = await fetch(`${ollamaUrl.replace(/\/$/, "")}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Empty prompt + keep_alive is the documented warmup pattern.
      body: JSON.stringify({ model, prompt: "", keep_alive: "30m", stream: false }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return NextResponse.json({ ok: false, error: `Ollama ${res.status}: ${text.slice(0, 200)}` }, { status: 502 });
    }
    return NextResponse.json({ ok: true, model });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Unknown" },
      { status: 502 },
    );
  }
}
