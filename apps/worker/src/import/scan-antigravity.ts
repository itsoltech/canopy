import { isAbsolute, join, relative, sep } from "node:path";
import type { JsonObject } from "@canopy/domain";
import { jsonString } from "../providers/json.ts";
import {
  ConfinementError,
  directoryEntries,
  lines,
  parseLine,
  readSourceText,
  snapshotOf,
  sourceExists,
  tailLines,
  type SourceFile,
} from "./read.ts";
import { HIDDEN } from "./masking.ts";
import { HEAD_BYTES, previewOf, SMALL_FILE, summary, TAIL_BYTES, timeMs, type ScanContext } from "./scan-types.ts";
import type { ImportRootPath } from "./source-key.ts";

const SESSION_ID = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

function transcript(root: string, session: string): SourceFile {
  return { root, path: join(root, "brain", session, ".system_generated", "logs", "transcript_full.jsonl") };
}

/** Settings and skills can also have signed keys under the same root. Only a full transcript is a history source. */
export function antigravitySessionId(file: SourceFile): string {
  const id = relative(file.root, file.path).split(sep)[1];

  if (!id || !SESSION_ID.test(id) || transcript(file.root, id).path !== file.path)
    throw new ConfinementError("the source is not an Antigravity transcript");

  return id;
}

/** agy 1.5.20 writes a full transcript and an abridged one with clipped prompt, reply and tool fields. */
export function* scanAntigravity(root: ImportRootPath, context: ScanContext) {
  const brain = join(root.path, "brain");
  const directories = lastDirectories(root.path);

  for (const session of directoryEntries({ root: root.path, path: brain })) {
    if (context.full()) return;

    if (!session.isDirectory() || !SESSION_ID.test(session.name)) continue;
    const file = transcript(root.path, session.name);

    if (!sourceExists(file)) continue;

    try {
      const cwd = directories.get(session.name) ?? "";
      yield transcriptSummary(root, context, file, session.name, cwd);
    } catch {
      context.skipped += 1;
    }
  }
}

/** The CLI remembers only the last conversation in each workspace. Missing or ambiguous mappings stay unknown. */
function lastDirectories(root: string) {
  const cache = { root, path: join(root, "cache", "last_conversations.json") };
  const source = parseLine(readSourceText(cache, SMALL_FILE) ?? "");
  const directories = new Map<string, string>();

  for (const [cwd, value] of Object.entries(source ?? {})) {
    const id = jsonString(value);

    if (SESSION_ID.test(id) && isAbsolute(cwd) && !cwd.includes("\0"))
      directories.set(id, directories.has(id) ? "" : cwd);
  }

  return directories;
}

/** The CLI adds local context and settings after USER_REQUEST. Only this envelope contains the typed text. */
export function antigravityPrompt(entry: JsonObject): string | undefined {
  if (entry["type"] !== "USER_INPUT" || entry["source"] !== "USER_EXPLICIT") return undefined;
  const text = jsonString(entry["content"]);

  if (text === HIDDEN) return text;
  const match = /^<USER_REQUEST>\r?\n([\s\S]*)\r?\n<\/USER_REQUEST>(?=$|\r?\n<ADDITIONAL_METADATA>)/.exec(text);

  return match?.[1] ?? "";
}

function transcriptSummary(
  root: ImportRootPath,
  context: ScanContext,
  file: SourceFile,
  nativeId: string,
  cwd: string,
) {
  const snapshot = snapshotOf(file);
  const bytes = Number(snapshot.size);
  const small = bytes <= SMALL_FILE;
  const head = lines(file, 0, small ? bytes : HEAD_BYTES);
  let startedMs: number | undefined;
  let updatedMs: number | undefined;
  let turns = 0;
  let preview = "";
  let flagged = 0;

  for (const line of head) {
    const entry = parseLine(line.text);

    if (!entry) continue;
    const at = timeMs(entry["created_at"]);

    if (at !== undefined) {
      startedMs ??= at;
      updatedMs = at;
    }

    if (antigravityPrompt(entry) === undefined) continue;
    turns += 1;

    if (turns === 1) {
      const first = previewOf(context.masker, entry, antigravityPrompt);
      preview = first.text;
      flagged += first.found;
    }
  }

  if (!small) {
    for (const line of tailLines(file, TAIL_BYTES, bytes).reverse()) {
      const at = timeMs(parseLine(line)?.["created_at"]);

      if (at !== undefined) {
        updatedMs = at;
        break;
      }
    }
  }

  const directory = context.masker.field(cwd);

  return summary(root, context, {
    path: file.path,
    nativeId,
    bytes,
    snapshot,
    cwd: directory.found ? "" : cwd,
    title: "",
    preview,
    flagged: flagged + directory.found,
    turns: small ? turns : 0,
    startedMs,
    updatedMs: updatedMs ?? Number(snapshot.modifiedMs),
    cliVersion: "",
    format: "supported",
    origin: "unknown",
    empty: small && turns === 0,
  });
}
