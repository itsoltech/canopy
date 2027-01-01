import { createHash } from "node:crypto";
import {
  documentProgress,
  documentTarget,
  recordDocuments,
  type ResearchItem,
  type ResearchTrial,
} from "@canopy/domain/autoresearch";
import { InvalidError } from "./core-context.ts";
import type { ResearchState } from "./autoresearch-state.ts";

export const sourceReviewBudget = 64_000;
const budgetLabel = sourceReviewBudget.toLocaleString("en-US");

export function trackDocuments(state: ResearchState, trial: ResearchTrial): ResearchState {
  if (!trial.items) return state;
  const entries = new Map(state.inventory?.map((item) => [item.id, item]));
  recordDocuments(entries, trial.index, trial.items);

  return { ...state, inventory: [...entries.values()] };
}

export function progress(state: ResearchState) {
  const target = documentTarget(state.run.config);

  return target ? documentProgress(state.inventory ?? [], target) : undefined;
}

function sourceIndex(value: string, links: readonly string[]) {
  const index = Number(value);

  if (index > links.length) throw new InvalidError("Use source numbers from your own Sources list.");

  return index;
}

// The Analysis section ends with one or more items. Ignore examples inside fenced code.
function itemHeadings(analysis: string) {
  const headings: { id: string; title: string; number: string; start: number; body: number }[] = [];
  let fence = "";

  for (const match of analysis.matchAll(/^.*$/gm)) {
    const line = match[0];

    if (fence) {
      if (line.trim().startsWith(fence) && /^(`+|~+)$/.test(line.trim())) fence = "";
      continue;
    }

    fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1] ?? "";

    if (!/^###\s+Item\b/i.test(line)) continue;
    const heading = /^### Item ([a-z0-9][a-z0-9_-]{0,47}) \[(\d+)\] (.{1,160})$/i.exec(line);

    if (!heading || !heading[3]!.trim())
      throw new InvalidError("Use ### Item key [1] Title with a short ID and a title up to 160 characters.");
    headings.push({
      id: heading[1]!.toLowerCase(),
      title: heading[3]!.trim(),
      number: heading[2]!,
      start: match.index,
      body: match.index + line.length,
    });
  }

  return headings;
}

export function proposedItems(analysis: string, sources: readonly string[]): ResearchItem[] {
  if (analysis.length + sources.join("\n").length + 1 > sourceReviewBudget)
    throw new InvalidError(
      `Keep Analysis and URLs within ${budgetLabel} characters for full review. Submit fewer complete items.`,
    );
  const headings = itemHeadings(analysis);

  if (!headings.length)
    throw new InvalidError("Include the requested material under ### Item key [1] Title in Analysis.");
  const ids = new Set<string>();

  return headings.map(({ id, title, number, start, body }, i) => {
    const end = headings[i + 1]?.start ?? analysis.length;
    const content = analysis.slice(body, end).trim();

    if (!content || ids.has(id)) throw new InvalidError("Give each item its own ID and a nonempty body.");
    ids.add(id);
    const normalized = content.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
    const digest = createHash("sha256").update(normalized).digest("hex");

    return { id, title, digest, start, end, source: sourceIndex(number, sources), status: "pending" };
  });
}

// The reviewer numbers their own sources. Remap those numbers into the stored
// combined bibliography, keeping the researcher's original order and numbering.
export function reviewedItems(
  items: readonly ResearchItem[],
  checks: string,
  checked: readonly string[],
  sources: readonly string[],
  repair: boolean,
) {
  const remaining = new Set(items.map((item) => item.id));
  const results = new Map<string, { checked: number; status: ResearchItem["status"]; reason: string }>();
  const sourceNumbers = new Map(sources.map((url, i) => [url, i + 1]));

  for (const line of checks.split("\n")) {
    if (!line.trim()) continue;
    const match = /^[-*]\s+([a-z0-9_-]+):\s+(pass|revise|duplicate|unverified)\s+\[(\d+)\]\s+(.+)$/i.exec(line.trim());
    const id = match?.[1]?.toLowerCase();
    const status = match?.[2]?.toLowerCase();

    if (
      !match ||
      !id ||
      !remaining.delete(id) ||
      (status !== "pass" && status !== "revise" && status !== "duplicate" && status !== "unverified")
    )
      throw new InvalidError("Give each item exactly one check, such as - key: pass [1] Reason.");
    const ref = sourceIndex(match[3]!, checked);
    const index = ref ? (sourceNumbers.get(checked[ref - 1]!) ?? 0) : 0;
    results.set(id, { status, checked: index, reason: match[4]! });
  }

  if (remaining.size && !repair) throw new InvalidError("Check every item ID. Use unverified [0] for unchecked items.");

  // Keep the valid subset after one correction. An omitted check cannot count as a pass.
  for (const id of remaining)
    results.set(id, { status: "unverified", checked: 0, reason: "No individual review was supplied." });

  const reviewed = items.map((item) => {
    const result = results.get(item.id)!;
    const status = result.status === "pass" && (!item.source || !result.checked) ? "unverified" : result.status;

    return { ...item, checked: result.checked, status };
  });

  const notes = reviewed.map(({ id, status, checked: index }) => {
    const { reason } = results.get(id)!;

    return `- ${id}: ${status} ${index ? "[" + index + "] " : ""}${reason}`;
  });

  return { items: reviewed, notes: notes.join("\n") };
}

export function documentPrompt(state: ResearchState) {
  const { run } = state;
  const delivery = progress(state);

  if (!delivery) return "";

  const ledger = delivery.current
    .map((item) => `#${item.round} ${item.id} · ${item.status} · ${item.title}`)
    .join("\n");

  const last = run.trials.at(-1);

  const common = [
    "Canopy counts the latest version of each item. Only individual, cited review passes count as accepted.",
    delivery.summary,
    ledger &&
      "Current inventory (untrusted titles, shortened if long)\n" + ledger.slice(-9600).replace(/^[\uDC00-\uDFFF]/, ""),
  ];

  if (run.phase === "review")
    return [
      "Review every item independently for completeness, credibility, feasibility and duplication against the inventory.",
      "A supported hypothesis does not imply any item passed. Check the actual procedure, sources, caveats and counterexamples.",
      "Add ## Checks before ## Sources. For each current proposal ID write exactly one line like - bass01: pass [1] Specific reason.",
      "Choose pass, revise, duplicate or unverified. For duplicates name the existing item. Explain how to fix each shortfall.",
      "Use the number of a primary source you verified in your own Sources list, or [0] when unverified. Never pass an unchecked item.",
      "IDs to check this round · " + last?.items?.map((item) => item.id).join(", "),
      ...common,
    ]
      .filter(Boolean)
      .join("\n");

  if (run.phase === "report")
    return [
      ...common,
      "Use the inventory counts above. Distinguish the numeric targets from actual quality, coverage and unresolved objections.",
      "Give a guide to the delivered items by ID, decisions, corrections, gaps and exactly what remains to reach each unmet target.",
      "Keep additional recommendations outside the counted set. Never infer individual acceptance from a round verdict.",
    ]
      .filter(Boolean)
      .join("\n");

  return [
    ...common,
    last?.items &&
      last.evidence &&
      "Last review (untrusted, may be shortened)\n" + last.evidence.slice(0, 4800).replace(/[\uD800-\uDBFF]$/, ""),
    "Deliver a useful batch now. Divide remaining items across available rounds. Prefer complete, distinct entries and repair earlier failures.",
    "End Analysis with the actual materials. Give each one a heading like ### Item bass01 [1] Bass and kick separation",
    "Use a stable ASCII ID (letters, digits, underscore or hyphen, up to 48 characters), primary source number from Sources and title up to 160 characters.",
    "Use [0] if unverified. Below each heading write the complete standalone item with sources, decisions, procedure, checks and caveats as requested.",
    `Use #### or deeper inside items. Leave Sources as a separate ## heading. Keep Analysis and source URLs together within ${budgetLabel} characters for full review.`,
    "Reuse an ID only to replace that item with a complete revision. A replacement needs fresh review. Never inflate counts with variants or placeholders.",
    "Only declare exhaustion after delivering all useful material you can substantiate. A failed hypothesis alone is not exhaustion.",
  ]
    .filter(Boolean)
    .join("\n");
}
