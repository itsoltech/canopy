import { Schema } from "effect";

// The owner can inspect, edit and reuse this line in any client's instructions.
export function documentTarget(config: { mode: string; instructions?: string | undefined }) {
  if (config.mode !== "sources") return;
  const line = config.instructions?.trim().split(/\r?\n/, 1)[0] ?? "";
  const match = /^Deliverables v1:\s*([1-9]\d{0,8})(?:\s*\/\s*(100|[1-9]?\d)%)?\s*$/i.exec(line);

  return match ? { count: Number(match[1]), percent: Number(match[2] ?? 0) } : undefined;
}

const itemFields = {
  id: Schema.String,
  title: Schema.String,
  digest: Schema.String,
  status: Schema.Literals(["pending", "pass", "revise", "duplicate", "unverified"]),
};

// Keep the text in the analysis and the reasons in the evidence so older readers
// and plain Markdown exports always have the full material.
export const researchItem = Schema.Struct({
  ...itemFields,
  start: Schema.Int,
  end: Schema.Int,
  source: Schema.Int,
  checked: Schema.optional(Schema.Int),
});

export type ResearchItem = typeof researchItem.Type;

export const documentEntry = Schema.Struct({ ...itemFields, round: Schema.Int, position: Schema.Int });

export type DocumentEntry = typeof documentEntry.Type;

export function recordDocuments(entries: Map<string, DocumentEntry>, round: number, items: readonly ResearchItem[]) {
  for (const [position, { id, title, status, digest }] of items.entries()) {
    entries.set(id, { id, title, status, digest, round, position });
  }
}

export function documentProgress(
  entries: Iterable<DocumentEntry>,
  target: NonNullable<ReturnType<typeof documentTarget>>,
) {
  const titles = new Set<string>();
  const bodies = new Set<string>();
  const current: DocumentEntry[] = [];
  let accepted = 0;
  let duplicates = 0;

  for (const item of entries) {
    const title = item.title.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

    if (item.status === "duplicate" || titles.has(title) || bodies.has(item.digest)) {
      duplicates++;
      current.push({ ...item, status: "duplicate" });
      continue;
    }

    titles.add(title);
    bodies.add(item.digest);
    current.push(item);

    if (item.status === "pass") accepted++;
  }

  const count = current.length - duplicates;
  const missing = Math.max(0, target.count - count);
  const required = Math.ceil((Math.max(count, target.count) * target.percent) / 100);
  const met = missing === 0 && accepted >= required;

  const format = (number: number) => number.toLocaleString("en-US");
  const rate = count ? (accepted / count).toLocaleString("en-US", { style: "percent", maximumFractionDigits: 2 }) : "";

  const summary = [
    met ? "Numeric targets reached" : "Partial delivery",
    `${format(count)} ${count === 1 ? "item" : "items"} (minimum ${format(target.count)}, ${format(missing)} missing)`,
    `${format(accepted)} of ${format(count)} passed individual review` + (rate && ` (${rate})`),
    target.percent &&
      `target ${target.percent}% (at least ${format(required)} ${required === 1 ? "pass" : "passes"} needed)`,
    `${format(duplicates)} ${duplicates === 1 ? "duplicate" : "duplicates"} excluded`,
  ]
    .filter(Boolean)
    .join(" · ");

  return { current, met, summary };
}
