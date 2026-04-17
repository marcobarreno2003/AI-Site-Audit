import { NextResponse } from "next/server";
import { PageSpeedError, runPageSpeed } from "@/lib/pagespeed";
import type { Strategy } from "@/types/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function normalizeUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) candidate = `https://${candidate}`;
  try {
    const u = new URL(candidate);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname.includes(".")) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export async function POST(req: Request) {
  let payload: { url?: string; strategy?: Strategy };
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const url = normalizeUrl(payload.url ?? "");
  if (!url) return NextResponse.json({ error: "Provide a valid http(s) URL" }, { status: 400 });
  const strategy: Strategy = payload.strategy === "desktop" ? "desktop" : "mobile";

  try {
    const metrics = await runPageSpeed(url, {
      strategy,
      apiKey: process.env.PAGESPEED_API_KEY || undefined,
    });
    return NextResponse.json({ metrics });
  } catch (err) {
    // PageSpeedError carries a user-facing message + optional hint. Pass both
    // to the client so the UI can render a structured, non-technical error.
    if (err instanceof PageSpeedError) {
      return NextResponse.json(
        { error: err.message, code: err.code, hint: err.hint },
        { status: err.httpStatus },
      );
    }
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
