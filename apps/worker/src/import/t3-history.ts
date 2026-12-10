import { createHash } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { ImportPageSchema, type ImportedTurn, type ReadImportPage } from "@canopy/contracts";
import { CommandError } from "../runtime/host-types.ts";
import { timeMs } from "./scan-types.ts";
import { objectOf, parseObject, str } from "@canopy/domain/json";
import { rowBytes, startsTurn, type T3Row } from "./t3-rows.ts";
import { t3TurnUsage } from "./t3-turn-usage.ts";
import { addLegacyActivity } from "./t3-activities.ts";
import { providerItem, t3Item, t3Status } from "./t3-items.ts";
import { readT3Attachments } from "./t3-attachments.ts";
import type { WorkerImport } from "./service.ts";
import { verifySourceKey } from "./source-key.ts";
import { openT3, t3Stores } from "./t3-database.ts";
import { t3Threads, type T3Thread } from "./t3-projection.ts";
import { draft, finish, setItem, turnBytes, type TurnDraft } from "./turns.ts";
import { attachmentInput, t3Transcript } from "./t3-transcript.ts";
import type { Masker } from "./masking.ts";

export function readT3Page(service: WorkerImport, command: ReadImportPage) {
  try {
    const roots = service.roots().roots;
    const { root, rel } = verifySourceKey(service.key, roots, command.sourceKey);
    const [name, version, encoded] = rel.split("/");
    const store = t3Stores.find((s) => s === name);

    if (root.agentCli !== "t3" || !store || (version !== "v1" && version !== "v2") || !encoded)
      throw new Error("invalid T3 source key");
    const id = Buffer.from(encoded, "base64url").toString();
    using source = openT3(root.path, store);
    const thread = source && Array.from(t3Threads(source, version, id))[0];

    if (!source || !thread || thread.deleted) throw new Error("the T3 thread no longer exists");
    const cursor = Number(command.cursor || "0");

    if (!Number.isSafeInteger(cursor) || cursor < 0)
      throw new CommandError("IMPORT_CURSOR", "the import position is not valid for this thread", false);

    const transcript = t3Transcript(source, version, thread);

    if (
      !command.snapshot ||
      !transcript ||
      transcript.snapshot.prefixSha256 !== command.snapshot.prefixSha256 ||
      transcript.snapshot.size !== command.snapshot.size
    )
      throw new CommandError("IMPORT_SOURCE_CHANGED", "the source changed since the scan; scan again", false);

    if (cursor > transcript.rows)
      throw new CommandError("IMPORT_CURSOR", "the import position is not valid for this thread", false);

    // The gateway commits a page cursor before marking the item done. A retry in that interval asks for EOF again.
    const page =
      cursor === transcript.rows
        ? create(ImportPageSchema, {
            turns: [],
            nextCursor: String(cursor),
            bytesRead: transcript.snapshot.size,
            done: true,
          })
        : historyPage(transcript, thread, cursor, command, service.masker(roots));

    if (transcript.partial && cursor === 0)
      page.warnings.push(
        "The inherited conversation is unavailable. Only messages saved directly in this fork can be imported.",
      );
    source.check();

    return page;
  } catch (error) {
    if (error instanceof CommandError) throw error;
    throw new CommandError("IMPORT_SOURCE", "Could not read the T3 thread. Close T3 Code and scan again.", false);
  }
}

type Transcript = NonNullable<ReturnType<typeof t3Transcript>>;

function sourceRef(row: T3Row, thread: T3Thread) {
  if (row.sourceThreadId !== thread.id) return JSON.stringify([row.sourceThreadId, row.id, "inherited"]);

  if (row.type === "user_message" || row.type === "assistant_message") {
    return JSON.stringify(["local", row.messageId ?? row.id]);
  }

  return JSON.stringify([row.type, row.id]);
}

interface HistoryTurn extends TurnDraft {
  promptPlaced: boolean;
  sourceItems: Map<string, string>;
  usage?: NonNullable<ReturnType<typeof t3TurnUsage>>;
}

function addRow(current: HistoryTurn, row: T3Row, thread: T3Thread, notes: string[]) {
  const b = parseObject(row.body ?? "");
  const at = timeMs(row.created);
  const updated = timeMs(row.runEnded) ?? timeMs(row.updated);
  const text = [row.text, ...notes].filter(Boolean).join("\n");
  const id = sourceRef(row, thread);

  const failed =
    b["outputIndicatesFailure"] === true || (row.type === "dynamic_tool" && objectOf(b["output"])["isError"] === true);

  const status = t3Status(failed ? "failed" : row.status, b["streaming"]);

  if (row.type.startsWith("activity:")) {
    addLegacyActivity(current, row.type.slice("activity:".length), b, text, row.status, id, at);
  } else {
    if (row.type === "user_message" && b["modelSwitch"]) {
      const selection = objectOf(b["modelSwitch"]);

      setItem(
        current,
        JSON.stringify([id, "model"]),
        providerItem("model_switch", { from: objectOf(selection["from"]), to: objectOf(selection["to"]) }),
        status,
        at,
      );
    }

    const intent = b["inputIntent"];

    if (
      row.type === "user_message" &&
      !current.promptPlaced &&
      intent !== "steer" &&
      intent !== "promoted_queued_to_steer"
    ) {
      current.prompt = text;
      current.promptPlaced = true;
    } else {
      const parent = row.parent
        ? (current.sourceItems.get(row.parent) ?? nativeItemId(row.sourceThreadId, row.parent))
        : "";

      current.sourceItems.set(row.id, itemId(row, thread));
      setItem(current, itemId(row, thread), t3Item(row.type, b, text, status), status, at, parent);
    }
  }

  current.model ||= row.model ?? "";
  current.providerTurnRef ||= row.providerTurn ?? "";

  if (row.type === "error" || row.type === "activity:provider.turn.start.failed") {
    current.error = str(objectOf(b["failure"])["message"]) || str(b["message"]) || text;
  }

  if (row.runStatus && row.runStatus !== "rolled_back") {
    if (row.runStatus === "completed") current.status = "completed";
    else if (row.runStatus === "failed" || row.runStatus === "error") current.status = "failed";
    else current.status = "interrupted";
  } else if (row.type === "assistant_message")
    current.status = row.status === "running" || b["streaming"] ? "interrupted" : "completed";
  else if (row.type === "error") current.status = "failed";

  if (updated !== undefined) current.endedMs = Math.max(current.endedMs ?? updated, updated);

  if (row.type === "provider_turn") {
    current.model = str(b["model"]) || current.model;
    current.providerTurnRef = str(b["nativeId"]) || current.providerTurnRef;

    const usage = t3TurnUsage(b);

    if (usage) current.usage = usage;
  }
}

function nativeItemId(thread: string, id: string) {
  return createHash("sha256")
    .update(JSON.stringify([thread, id]))
    .digest("hex");
}

function itemId(row: T3Row, thread: T3Thread) {
  if (row.type === "user_message" || row.type === "assistant_message") return sourceRef(row, thread);

  return nativeItemId(row.sourceThreadId, row.id);
}

function historyPage(
  transcript: Transcript,
  thread: T3Thread,
  cursor: number,
  command: ReadImportPage,
  masker: Masker,
) {
  const limit = Math.min(4 * 1024 ** 2, command.maxBytes || 4 * 1024 ** 2);
  const turns: ImportedTurn[] = [];
  let current: HistoryTurn | undefined;
  let previous: T3Row | undefined;
  let files: ImportedTurn["attachments"] = [];
  let remainingBytes = 10 * 1024 ** 2;
  let bytes = 0;
  let turnInput = 0;
  let next = 0;
  let read = 0n;

  const close = () => {
    if (!current) return;
    const turn = finish(command.threadId, thread.id, current, masker);

    // finish() may replace the tail of a large turn with an omission note.
    const messages = new Set(
      turn.events.flatMap((event) => {
        const item = event.body.case === "itemCompleted" ? event.body.value.item : undefined;

        return item?.content.case === "agentMessage" ? [item.itemId] : [];
      }),
    );

    const finished = turn.events.at(-1)?.body;

    if (finished?.case === "turnFinished" && current.usage) finished.value.usage = current.usage;
    turn.attachments = files.filter((file) => !file.itemId || messages.has(file.itemId));
    turns.push(turn);
    bytes += turnBytes(turn);
    current = undefined;
    remainingBytes = 10 * 1024 ** 2;
    files = [];
    turnInput = 0;
  };

  for (const row of transcript.timeline()) {
    const boundary = startsTurn(row, previous);
    previous = row;
    const attachment = transcript.attachments.get(next);
    const size = rowBytes(row);
    const total = BigInt(size + (attachment?.bytes ?? 0));

    if (next < cursor) {
      next++;
      read += total;
      continue;
    }

    if (cursor && next === cursor && !boundary)
      throw new CommandError("IMPORT_CURSOR", "the import position is not at a turn boundary", false);

    if (boundary) {
      close();

      if (bytes >= limit)
        return create(ImportPageSchema, { turns, nextCursor: String(next), bytesRead: read, done: false });
    }

    turnInput += size + Buffer.byteLength(row.id) + Buffer.byteLength(row.type);

    if (turnInput > 32 * 1024 ** 2)
      throw new CommandError("IMPORT_TOO_LARGE", "a T3 turn exceeds the import size limit", false);

    if (!current) {
      current = {
        ...draft(sourceRef(row, thread), "", timeMs(row.runStarted) ?? timeMs(row.created)),
        promptPlaced: false,
        sourceItems: new Map(),
      };
      current.status = "interrupted";
    }

    const imported = attachment
      ? readT3Attachments(
          attachmentInput(transcript.root, row),
          attachment.digest,
          masker,
          row.type === "assistant_message" ? itemId(row, thread) : "",
          remainingBytes,
          100 - files.length,
        )
      : undefined;

    const notes = imported?.notes ?? [];

    if (imported)
      for (const file of imported.files) {
        files.push(file);
        remainingBytes -= file.data.length;
      }

    addRow(current, row, thread, notes);
    next++;
    read += total;
  }

  close();

  return create(ImportPageSchema, { turns, nextCursor: String(next), bytesRead: read, done: true });
}
