import type { JsonObject, JsonValue } from "@canopy/domain";
import { Option, Schema } from "effect";
import { digest } from "../connectors/records.ts";
import { Invalid } from "../store/errors.ts";
import { canonicalJson } from "../store/instance-config.ts";
import { isUuid } from "../store/uuid.ts";

const item = Schema.Struct({ item_id: Schema.String, input: Schema.JsonObject });

const parse = Schema.decodeUnknownOption(
  Schema.Struct({
    account_id: Schema.String,
    operation: Schema.String,
    items: Schema.Array(item),
  }),
  { onExcessProperty: "error" },
);

type Request = typeof item.Type;

export type BatchItem = Request & {
  idempotency_key: string;
  status: "pending" | "unknown" | "conflict" | "failed" | "succeeded";
  summary?: string;
  url?: string;
};

export type Preview = { item_id: string; revision: string; additional_changes: readonly string[] };

export interface Batch {
  id: string;
  account_id: string;
  account_revision: string;
  operation: string;
  items_json: readonly BatchItem[];
  plan_json: readonly Preview[] | null;
  generation: number;
  call_id: string;
  needs_decision: number;
  name: string;
  approval: string | null;
}

export type BatchInput = ReturnType<typeof batchInput>;

const oneLine = (s: string, max: number) =>
  s.length > 0 && s.length <= max && s.trim() === s && !/[\p{Cc}\p{Cf}]/u.test(s);

function batchSize(args: JsonObject) {
  return JSON.stringify(args, (key, value: JsonValue) => {
    if (/password|authorization|secret|access[_-]?token|api[_-]?key/i.test(key))
      throw new Invalid("Keep credentials out of batch inputs. Use the connected account.");

    return value;
  }).length;
}

export function batchInput(args: JsonObject, botId: string) {
  const request = Option.getOrThrowWith(parse(args), () => new Invalid("Choose a connector, operation and items."));
  const { account_id, operation, items } = request;

  if (
    !isUuid(account_id) ||
    !oneLine(operation, 100) ||
    !items.length ||
    items.length > 50 ||
    batchSize(args) > 64_000 ||
    items.some((i) => !oneLine(i.item_id, 200)) ||
    new Set(items.map((i) => i.item_id)).size !== items.length
  )
    throw new Invalid("Use 1–50 unique item IDs and a short operation. Keep the request under 64,000 characters.");

  // A retry or reordered subset must name the same operation on the provider, even after a crash.
  const entries = items.map((i) => ({
    ...i,
    idempotency_key: digest(canonicalJson([botId, account_id.toLowerCase(), operation, i])),
    status: "pending" as const,
  }));

  return {
    account_id: account_id.toLowerCase(),
    operation,
    entries,
    fingerprint: digest(
      entries
        .map((i) => i.idempotency_key)
        .sort()
        .join(","),
    ),
  };
}

const preview = Schema.decodeUnknownOption(
  Schema.Struct({
    item_id: Schema.String,
    revision: Schema.String,
    additional_changes: Schema.Array(Schema.String),
  }),
  { onExcessProperty: "error" },
);

export function readPreview(itemId: string, response: JsonObject | undefined) {
  const plan = Option.getOrUndefined(preview(response));

  if (
    !plan ||
    plan.item_id !== itemId ||
    !oneLine(plan.revision, 512) ||
    plan.additional_changes.length > 30 ||
    plan.additional_changes.some((c) => !oneLine(c, 800))
  )
    return;

  return plan;
}

const outcome = Schema.decodeUnknownOption(
  Schema.Struct({
    item_id: Schema.String,
    status: Schema.Literals(["succeeded", "failed", "conflict", "unknown", "not_applied"]),
    summary: Schema.String,
    url: Schema.optional(Schema.String),
  }),
  { onExcessProperty: "error" },
);

export function baseItem({ item_id, input, idempotency_key }: BatchItem) {
  return { item_id, input, idempotency_key };
}

export function readOutcome(entry: BatchItem, response: JsonObject | undefined, reconciling = false): BatchItem {
  const result = Option.getOrUndefined(outcome(response));
  const base = baseItem(entry);

  if (
    !result ||
    result.item_id !== entry.item_id ||
    !result.summary.trim() ||
    result.status === "unknown" ||
    (!reconciling && result.status === "not_applied")
  )
    return {
      ...base,
      status: "unknown",
      summary: "No confirmed result. Resume to check the service before any retry.",
    };
  const url = result.url && result.url.length <= 1000 ? URL.parse(result.url) : undefined;

  return {
    ...base,
    status: result.status === "not_applied" ? "pending" : result.status,
    summary: result.summary.slice(0, 800),
    ...(url?.protocol === "https:" && !url.username && !url.password && { url: url.href }),
  };
}

export function batchSummary(batch: Batch) {
  const items = batch.items_json;
  const succeeded = items.filter((i) => i.status === "succeeded").length;

  const status =
    succeeded === items.length
      ? "succeeded"
      : succeeded
        ? "partial"
        : items.some((i) => i.status === "unknown")
          ? "unknown"
          : items.some((i) => i.status === "pending")
            ? "pending"
            : "failed";

  return {
    batch_id: batch.id,
    operation: batch.operation,
    account_id: batch.account_id,
    status,
    succeeded,
    total: items.length,
    ...(batch.approval && { approval: batch.approval }),
  };
}

export function batchResult(batch: Batch) {
  return {
    ...batchSummary(batch),
    items: batch.items_json.map(({ item_id, status, summary, url }) => ({
      item_id,
      status,
      ...(summary && { summary }),
      ...(url && { url }),
    })),
  };
}

// Web approval details support Markdown. Keep service data literal even when it contains links or markup.
function literal(value: string | JsonObject) {
  return "`" + JSON.stringify(value).replaceAll("`", "\\u0060") + "`";
}

export function batchPrompt(batch: Batch) {
  const plan = batch.plan_json ?? [];

  const extra = plan.flatMap((p) =>
    p.additional_changes.map((change) => `Additional change to ${literal(p.item_id)} · ${literal(change)}`),
  );

  const lines = plan.map((p) => {
    const item = batch.items_json.find((i) => i.item_id === p.item_id);

    if (!item) throw new Invalid("The reviewed item is unavailable.");

    return `Item ${literal(p.item_id)} · ${literal(item.input)}`;
  });

  const title = extra.length
    ? "Needs approval · Apply the requested changes and additional edits?"
    : "Needs approval · Apply connector changes?";

  const details = [
    ...(extra.length ? ["This includes extra changes that may belong to other people.", ...extra] : []),
    `Account · ${literal(batch.name)} (${batch.account_id})`,
    `Operation · ${literal(batch.operation)} · ${lines.length} of ${batch.items_json.length} items`,
    ...lines,
  ];

  return [title, details.join("\n\n")].join("\n");
}
