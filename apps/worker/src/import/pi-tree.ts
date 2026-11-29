import type { JsonObject, JsonValue } from "@canopy/domain";
import { isString, jsonObject, jsonString } from "../providers/json.ts";
import { MalformedSessionError } from "./claude-index.ts";
import { lines, parseLine, readRange, type SourceFile } from "./read.ts";

export type PiCli = "pi" | "oh-my-pi";

const MAX_RECORD = 16 * 1024 ** 2;
const MAX_ENTRIES = 250_000;

interface Span {
  readonly offset: number;
  readonly end: number;
}

interface Node extends Span {
  readonly parent: string;
  readonly prompt: boolean;
  readonly visible: boolean;
}

export function piText(content: JsonValue | undefined): string {
  if (isString(content)) return content;

  if (!Array.isArray(content)) return "";

  return content
    .flatMap((part) => {
      const block = jsonObject(part);

      if (block?.["type"] === "text") return [jsonString(block["text"])];

      if (block?.["type"] === "image") return ["[image]"];

      return [];
    })
    .join("\n");
}

/** User turns include OMP user-attributed collaboration and skill prompts. Hidden extension data is excluded. */
export function piPrompt(entry: JsonObject): JsonObject | undefined {
  const message = entry["type"] === "message" ? jsonObject(entry["message"]) : undefined;

  if (message?.["role"] === "user") return message;

  if (message?.["role"] === "bashExecution") return { content: `!${jsonString(message["command"])}` };
  const custom = entry["type"] === "custom_message" ? entry : message?.["role"] === "custom" ? message : undefined;

  return custom?.["attribution"] === "user" &&
    (custom["customType"] === "skill-prompt" || custom["customType"] === "collab-prompt")
    ? custom
    : undefined;
}

export function hasPiHeader(entry: JsonObject | undefined): entry is JsonObject {
  return (
    entry?.["type"] === "session" &&
    isString(entry["id"]) &&
    entry["id"].length > 0 &&
    entry["id"].length <= 256 &&
    isString(entry["cwd"])
  );
}

export function piTitle(entry: JsonObject): string | undefined {
  if (entry["type"] === "session_info") return jsonString(entry["name"]);

  if (entry["type"] === "title" || entry["type"] === "session")
    return isString(entry["title"]) ? entry["title"] : undefined;

  return undefined;
}

/** Only offsets and parent IDs are retained. v1 was linear and gains stable IDs from offsets. */
export function indexPi(file: SourceFile, end: number, cli: PiCli) {
  const nodes = new Map<string, Node>();
  let header: Span | undefined;
  let title: Span | undefined;
  let sessionId = "";
  let linear = false;
  let leaf = "";
  let lastSelf = "";
  let skipped = 0;
  let read = 0;

  for (const line of lines(file, 0, end, MAX_RECORD)) {
    read = line.end;

    if (line.end - line.offset - 1 > MAX_RECORD)
      throw new MalformedSessionError("a Pi session record exceeds the import size limit");
    const entry = parseLine(line.text);

    if (!entry) {
      if (!header && line.text.trim()) throw new MalformedSessionError("invalid Pi session header");

      if (line.text.trim()) skipped++;
      continue;
    }

    const span = { offset: line.offset, end: line.end };

    if (!header) {
      if (cli === "oh-my-pi" && !line.offset && entry["type"] === "title" && entry["v"] === 1) {
        title = span;
        continue;
      }

      if (!hasPiHeader(entry)) throw new MalformedSessionError("invalid Pi session header");
      header = span;
      title ??= piTitle(entry) === undefined ? undefined : span;
      sessionId = jsonString(entry["id"]);
      linear = (entry["version"] ?? 1) === 1;
      continue;
    }

    const id = linear ? String(line.offset) : jsonString(entry["id"]);
    const parent = linear ? leaf : jsonString(entry["parentId"]);

    if (
      !id ||
      id.length > 256 ||
      parent.length > 256 ||
      nodes.has(id) ||
      (!linear && entry["parentId"] !== null && !isString(entry["parentId"]))
    ) {
      throw new MalformedSessionError("invalid entry in the Pi session tree");
    }

    if (nodes.size >= MAX_ENTRIES) throw new MalformedSessionError("the Pi session exceeds the import entry limit");
    const prompt = !!piPrompt(entry);
    const role = entry["type"] === "message" ? jsonObject(entry["message"])?.["role"] : undefined;

    const visible =
      prompt ||
      role === "assistant" ||
      role === "toolResult" ||
      role === "bashExecution" ||
      entry["type"] === "compaction" ||
      entry["type"] === "branch_summary";

    nodes.set(id, { ...span, parent, prompt, visible });

    if (entry["type"] === "session_info") title = span;
    leaf = cli === "oh-my-pi" && "activeLeafId" in entry ? jsonString(entry["activeLeafId"]) : id;

    if (leaf === id) lastSelf = id;
  }

  if (!header) throw new MalformedSessionError("missing Pi session header");

  if (leaf && !nodes.has(leaf)) leaf = lastSelf;
  const active: Node[] = [];

  while (leaf) {
    const node = nodes.get(leaf);

    if (!node) throw new MalformedSessionError("the active Pi branch contains a missing or repeated parent");
    nodes.delete(leaf);

    if (node.visible) active.push(node);
    leaf = node.parent;
  }

  active.reverse();

  const positions = new Map<number, number>();

  for (const [i, node] of active.entries()) {
    if (i === 0 || node.prompt) positions.set(node.offset, i);
  }

  return { active, positions, title, sessionId, skipped, read };
}

/** Adjacent records share a bounded window, even on branches whose entries appear out of order in the journal. */
export function piRecords(file: SourceFile, end: number) {
  let buffer: Buffer = Buffer.alloc(0);
  let start = 0;

  return (span: Span) => {
    if (span.offset < start || span.end > start + buffer.length) {
      start = span.offset;
      const length = Math.min(end - start, Math.max(256 * 1024, span.end - start));
      buffer = readRange(file, start, length);
    }

    const bytes = buffer.subarray(span.offset - start, span.end - start);
    const entry = parseLine(bytes.toString("utf8"));

    if (!entry || bytes.length !== span.end - span.offset)
      throw new MalformedSessionError("the Pi session changed while reading its branch");

    return entry;
  };
}
