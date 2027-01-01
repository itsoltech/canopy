import type { HistoryEntry } from "./provider-history-rows.ts";

/** Budget in UTF-8 bytes. One byte/token is conservative for byte-level tokenizers.
 * Reserve half the target window for platform instructions, tools and the reply. */
export function providerHistoryBudget(windowTokens: number | undefined, currentInput: string) {
  const available = (windowTokens ?? 32_768) / 2 - Buffer.byteLength(currentInput);

  return Math.max(0, Math.min(256 * 1024, Math.floor(available)));
}

export function utf8Prefix(text: string, bytes: number) {
  if (bytes <= 0) return "";
  const buffer = Buffer.from(text.slice(0, bytes + 1));

  if (buffer.length <= bytes) return text;
  let end = bytes;

  while (end > 0 && (buffer[end]! & 0xc0) === 0x80) end--;

  return buffer.subarray(0, end).toString();
}

function excerptText(text: string, bytes: number, includeTail: boolean) {
  if (!includeTail || Buffer.byteLength(text) <= bytes) return utf8Prefix(text, bytes);
  const encoded = Buffer.from(text.slice(-bytes));
  const headBytes = Math.floor(bytes / 2);
  let start = encoded.length - (bytes - headBytes);

  while (start < encoded.length && (encoded[start]! & 0xc0) === 0x80) start++;

  return utf8Prefix(text, headBytes) + "…" + encoded.subarray(start).toString();
}

type Excerpt = { order: number; line: string };

export class HistorySummary {
  omitted = false;
  readonly #full: string[] = [];
  #total = 0;
  #count = 0;
  #origin?: Excerpt;
  #plan?: Excerpt;
  #goal?: Excerpt;
  #compaction?: Excerpt;
  readonly #recent: Excerpt[] = [];
  readonly #corrections: Excerpt[] = [];
  readonly #turns = new Set<string>();
  #payloadBytes: number;
  constructor(
    readonly budget: number,
    readonly purpose: "switch" | "fork" = "switch",
  ) {
    // JSON envelopes and normalized deltas can be larger than the rendered text.
    this.#payloadBytes = Math.max(128 * 1024, budget * 6);
  }
  admitPayload(bytes: number) {
    if (bytes > Math.min(this.#payloadBytes, Math.max(32 * 1024, this.budget * 2))) {
      this.omitted = true;

      return false;
    }

    this.#payloadBytes -= bytes;

    return true;
  }
  add(entry: HistoryEntry) {
    const line = JSON.stringify(entry);
    this.#total += Buffer.byteLength(line) + (this.#count ? 1 : 0);

    if (this.#total <= this.budget) this.#full.push(line);
    else this.#full.length = 0;
    this.#count++;

    if (entry.turn_id) this.#turns.add(entry.turn_id);
    const maxText = Math.max(48, Math.min(2048, Math.floor(this.budget / 7)));
    const preview = excerptText(entry.text, maxText, entry.role === "tool");

    const excerpt = {
      order: this.#count,
      line:
        preview === entry.text
          ? line
          : JSON.stringify({ ...entry, text: entry.role === "tool" ? preview : preview + "…" }),
    };

    if (!this.#origin && ["user", "agent"].includes(entry.role)) this.#origin = excerpt;

    if (entry.kind === "plan") this.#plan = excerpt;

    if (entry.kind === "goal") this.#goal = excerpt;

    if (entry.kind === "compaction") this.#compaction = excerpt;

    if (entry.role === "user") {
      this.#corrections.push(excerpt);

      if (this.#corrections.length > 16) this.#corrections.shift();
    }

    this.#recent.push(excerpt);

    if (this.#recent.length > 16) this.#recent.shift();
  }
  finish() {
    if (!this.#count && !this.omitted) return "";

    if (!this.omitted && this.#total <= this.budget && this.#full.length) return this.#full.join("\n");

    const header =
      this.purpose === "fork"
        ? "Excerpts from the inherited conversation."
        : `Quoted history excerpts. Use read_provider_history to page the complete records, search a phrase or path, or select a turn_id or item_id. Check the current state before repeating any action with an unconfirmed outcome.`;

    let remaining = this.budget - Buffer.byteLength(header);

    if (remaining <= 0) return utf8Prefix(header, this.budget);
    const chosen = new Map<number, string>();

    const candidates = [
      this.#origin,
      this.#corrections.at(-1),
      this.#goal,
      this.#plan,
      this.#compaction,
      ...this.#recent.toReversed(),
      ...this.#corrections.toReversed(),
    ];

    for (const candidate of candidates) {
      if (!candidate || chosen.has(candidate.order)) continue;
      const size = Buffer.byteLength(candidate.line) + 1;

      if (size > remaining) continue;
      chosen.set(candidate.order, candidate.line);
      remaining -= size;
    }

    const lines = [...chosen].sort(([a], [b]) => a - b).map(([, line]) => line);
    const inventory = [...this.#turns].reverse();
    const ids: string[] = [];
    let space = remaining - 9;

    for (const id of inventory) {
      if (space < id.length + 1) break;
      space -= id.length + 1;
      ids.unshift(id);
    }

    if (ids.length) lines.push(`Turn IDs: ${ids.join(" ")}`);

    return [header, ...lines].join("\n");
  }
}
