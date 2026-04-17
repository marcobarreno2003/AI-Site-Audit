import type { Recommendation } from "@/types/audit";

/**
 * Events emitted as a growing JSON string is parsed incrementally.
 * Used to render summary text and recommendation cards as soon as the model
 * finishes each logical unit, without waiting for the full response.
 */
export type ParseEvent =
  | { type: "summary"; summary: string }
  | { type: "recommendation"; index: number; rec: Recommendation };

/**
 * Parses a growing stream of JSON matching this shape:
 *   { "summary": "...", "recommendations": [ {...}, {...}, ... ] }
 *
 * feed() is called with each new delta from the LLM. It returns any new events
 * unlocked by the delta — the summary string as soon as its closing quote
 * arrives, and each recommendation object as soon as its closing brace lands.
 */
export class IncrementalAnalysisParser {
  private buffer = "";
  private summaryEmitted = false;
  private recsEmitted = 0;

  feed(delta: string): ParseEvent[] {
    this.buffer += delta;
    const events: ParseEvent[] = [];

    if (!this.summaryEmitted) {
      const s = this.tryExtractSummary();
      if (s !== null) {
        events.push({ type: "summary", summary: s });
        this.summaryEmitted = true;
      }
    }

    const recsKey = this.buffer.indexOf('"recommendations"');
    if (recsKey === -1) return events;
    const arrStart = this.buffer.indexOf("[", recsKey);
    if (arrStart === -1) return events;

    // Walk the array, emitting balanced {...} objects.
    let i = arrStart + 1;
    let seen = 0;
    while (i < this.buffer.length) {
      while (i < this.buffer.length && /[\s,]/.test(this.buffer[i]!)) i++;
      if (i >= this.buffer.length) break;
      if (this.buffer[i] === "]") break;
      if (this.buffer[i] !== "{") {
        i++;
        continue;
      }

      const start = i;
      let depth = 0;
      let inStr = false;
      let escape = false;
      while (i < this.buffer.length) {
        const c = this.buffer[i]!;
        if (escape) {
          escape = false;
          i++;
          continue;
        }
        if (c === "\\") {
          escape = true;
          i++;
          continue;
        }
        if (c === '"') {
          inStr = !inStr;
          i++;
          continue;
        }
        if (!inStr) {
          if (c === "{") depth++;
          else if (c === "}") {
            depth--;
            if (depth === 0) {
              i++;
              break;
            }
          }
        }
        i++;
      }
      if (depth !== 0) break; // object not closed yet — wait for more

      if (seen >= this.recsEmitted) {
        try {
          const obj = JSON.parse(this.buffer.slice(start, i));
          if (isRecommendation(obj)) {
            events.push({ type: "recommendation", index: seen, rec: obj });
            this.recsEmitted += 1;
          }
        } catch {
          // malformed slice — skip and continue; rest of the buffer may still parse later
        }
      }
      seen += 1;
    }

    return events;
  }

  get summarySent(): boolean {
    return this.summaryEmitted;
  }

  get recommendationsSent(): number {
    return this.recsEmitted;
  }

  private tryExtractSummary(): string | null {
    const keyIdx = this.buffer.indexOf('"summary"');
    if (keyIdx === -1) return null;
    let i = this.buffer.indexOf(":", keyIdx);
    if (i === -1) return null;
    i += 1;
    while (i < this.buffer.length && /\s/.test(this.buffer[i]!)) i++;
    if (this.buffer[i] !== '"') return null;
    const strStart = i + 1;
    let j = strStart;
    while (j < this.buffer.length) {
      const c = this.buffer[j]!;
      if (c === "\\") {
        j += 2;
        continue;
      }
      if (c === '"') {
        try {
          return JSON.parse(`"${this.buffer.slice(strStart, j)}"`) as string;
        } catch {
          return this.buffer.slice(strStart, j);
        }
      }
      j += 1;
    }
    return null; // string not closed yet
  }
}

function isRecommendation(x: unknown): x is Recommendation {
  if (!x || typeof x !== "object") return false;
  const r = x as Record<string, unknown>;
  return (
    typeof r.priority === "string" &&
    typeof r.title === "string" &&
    typeof r.description === "string" &&
    typeof r.category === "string"
  );
}
