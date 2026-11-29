import { dirname, basename, join } from "node:path";
import type { JsonObject } from "@canopy/domain";
import { isNumber, jsonObject, jsonString } from "../providers/json.ts";
import { maskText, maskedRecord } from "./masking.ts";
import { hasPiHeader, indexPi, piPrompt, piRecords, piText, piTitle, type PiCli } from "./pi-tree.ts";
import { directoryEntries, headLines, parseLine, snapshotOf, tailLines, type SourceFile } from "./read.ts";
import {
  HEAD_BYTES,
  PREVIEW_CHARS,
  previewOf,
  SMALL_FILE,
  summary,
  TAIL_BYTES,
  timeMs,
  type ScanContext,
  type SummaryInit,
} from "./scan-types.ts";
import type { ImportRootPath } from "./source-key.ts";

/** Pi and OMP group sessions by cwd. An explicit --session-dir puts .jsonl files directly in that directory. */
export function* scanPi(root: ImportRootPath, context: ScanContext, sharedSessions = false): Generator<SummaryInit> {
  if (root.agentCli !== "pi" && root.agentCli !== "oh-my-pi") return;

  for (const path of sessionFiles(root.path, root.agentCli, context)) {
    if (context.full()) return;

    try {
      const found = piSummary(root, context, { path, root: root.path }, root.agentCli, sharedSessions);

      if (found) yield found;
    } catch {
      context.skipped++;
    }
  }
}

function* sessionFiles(root: string, cli: PiCli, context: ScanContext): Generator<string> {
  for (const entry of directoryEntries({ root, path: root })) {
    if (context.full()) return;
    const path = join(root, entry.name);

    if (entry.isFile() && entry.name.endsWith(".jsonl")) yield path;

    if (!entry.isDirectory()) continue;
    // OMP also uses -home-relative, -tmp-relative, and previously used hashed group names.
    const group = cli === "pi" ? /^--.*--$/s : /^(?:-|(?:home|abs|tmp)-.*-[a-f\d]{64}$)/s;

    if (!group.test(entry.name)) continue;

    for (const file of directoryEntries({ root, path })) {
      if (context.full()) return;

      if (file.isFile() && file.name.endsWith(".jsonl")) yield join(path, file.name);
    }
  }
}

/** A legacy unmarked v1–3 file in a shared directory is readable by both engines and is listed once under Pi. */
function ompMarkers(header: JsonObject, entries: readonly (JsonObject | undefined)[]) {
  return (
    ["title", "origin", "inheritedThroughEntryId", "continuationOf", "additionalDirectories"].some(
      (key) => key in header,
    ) ||
    entries.some(
      (entry) =>
        entry &&
        ("activeLeafId" in entry ||
          jsonObject(entry["runtime"])?.["version"] ||
          entry["type"] === "title_change" ||
          entry["type"] === "session_init"),
    )
  );
}

function piSummary(root: ImportRootPath, context: ScanContext, file: SourceFile, cli: PiCli, sharedSessions: boolean) {
  const snapshot = snapshotOf(file);
  const size = Number(snapshot.size);
  const head = headLines(file, HEAD_BYTES, size);
  const first = parseLine(head[0] ?? "");
  const slot = first?.["type"] === "title" && first["v"] === 1;

  if (slot && cli !== "oh-my-pi") return undefined;
  const header = slot ? parseLine(head[1] ?? "") : first;

  if (!hasPiHeader(header)) return undefined;
  const small = size <= SMALL_FILE;
  const tail = small ? [] : tailLines(file, TAIL_BYTES, size).map(parseLine);

  if (sharedSessions) {
    const grouped = dirname(file.path) !== root.path && !/^--.*--$/s.test(basename(dirname(file.path)));
    const omp = slot || grouped || ompMarkers(header, [...head.map(parseLine), ...tail]);

    if (omp !== (cli === "oh-my-pi")) return undefined;
  }

  let updated = timeMs(header["timestamp"]);
  let turns = 0;
  let empty = false;
  let titleRecord = slot ? first : header;
  let promptRecord: JsonObject | undefined;

  if (small) {
    const index = indexPi(file, size, cli);
    const record = piRecords(file, size);
    empty = index.active.length === 0;
    const last = index.active.at(-1);

    if (last) updated = timeMs(record(last)["timestamp"]) ?? updated;

    if (index.title) titleRecord = record(index.title);

    for (const node of index.active) {
      if (!node.prompt) continue;
      turns++;
      promptRecord ??= record(node);
    }
  } else {
    // Avoid displaying a discarded branch's prompt until the entire parent chain can be established.
    for (const entry of tail) {
      updated = timeMs(entry?.["timestamp"]) ?? updated;

      if (cli === "pi" && entry?.["type"] === "session_info") titleRecord = entry;
    }
  }

  let flagged = 0;

  const found = () => {
    flagged++;
  };

  const meta = maskedRecord(header, context.masker, found);
  const title = previewOf(context.masker, titleRecord, piTitle);
  // Mask again after extracting the content blocks, before any preview cut can split a credential.
  const prompt = maskedRecord(promptRecord, context.masker, found);

  const preview = prompt
    ? maskText(piText(piPrompt(prompt)?.["content"]), context.masker, found)
        .replace(/\s+/g, " ")
        .trim()
    : "";

  const version = header["version"] ?? 1;

  return summary(root, context, {
    nativeId: jsonString(meta?.["id"]),
    path: file.path,
    snapshot,
    bytes: size,
    cwd: jsonString(meta?.["cwd"]),
    title: title.text,
    preview: preview.length > PREVIEW_CHARS ? `${preview.slice(0, PREVIEW_CHARS - 1).trimEnd()}…` : preview,
    startedMs: timeMs(header["timestamp"]),
    updatedMs: updated ?? Number(snapshot.modifiedMs),
    turns,
    origin: header["origin"] === "chrome" ? "app" : "cli",
    cliVersion: "",
    format: isNumber(version) && version >= 1 ? (version > 3 ? "newer" : "supported") : "unknown",
    empty,
    flagged: flagged + title.found,
  });
}
