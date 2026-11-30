import { create } from "@bufbuild/protobuf";
import { ImportPageSchema, ItemStatus, type ImportedTurn, type ReadImportPage } from "@canopy/contracts";
import { CommandError } from "../runtime/host-types.ts";
import { timeMs } from "./scan-types.ts";
import type { WorkerImport } from "./service.ts";
import { verifySourceKey } from "./source-key.ts";
import { openT3, t3Stores } from "./t3-database.ts";
import { t3Threads, type T3Thread } from "./t3-projection.ts";
import { draft, finish, setItem, turnBytes, type TurnDraft } from "./turns.ts";
import { t3Transcript } from "./t3-transcript.ts";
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

    if (cursor > 0 && cursor >= transcript.rows)
      throw new CommandError("IMPORT_CURSOR", "the import position is not valid for this thread", false);

    const page = textPage(transcript, thread, cursor, command, service.masker(roots));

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

function textPage(
  transcript: NonNullable<ReturnType<typeof t3Transcript>>,
  thread: T3Thread,
  cursor: number,
  command: ReadImportPage,
  masker: Masker,
) {
  const limit = Math.min(4 * 1024 ** 2, command.maxBytes || 4 * 1024 ** 2);
  const turns: ImportedTurn[] = [];
  let current: TurnDraft | undefined;
  let bytes = 0;
  let turnInput = 0;
  let next = 0;
  let read = 0n;

  const close = () => {
    if (!current) return;

    if (current.prompt || current.items.size) {
      const turn = finish(command.threadId, thread.id, current, masker);
      turns.push(turn);
      bytes += turnBytes(turn);
    }

    current = undefined;
  };

  for (const msg of transcript.messages()) {
    if (msg.text === null) throw new Error("the T3 message is too large");
    const size = Buffer.byteLength(msg.text);

    if (next < cursor) {
      next++;
      read += BigInt(size);
      continue;
    }

    if (cursor > 0 && next === cursor && msg.role !== "user")
      throw new CommandError("IMPORT_CURSOR", "the import position is not at a turn boundary", false);

    if (msg.role === "user") {
      close();

      if (bytes >= limit)
        return create(ImportPageSchema, { turns, nextCursor: String(next), bytesRead: read, done: false });
      turnInput = 0;
    }

    turnInput += size + Buffer.byteLength(msg.id);

    if (turnInput > 32 * 1024 ** 2)
      throw new CommandError("IMPORT_TOO_LARGE", "a T3 turn exceeds the import size limit", false);
    const at = timeMs(msg.created);

    if (!current) {
      current = draft(msg.id, msg.role === "user" ? msg.text : "", at);
      current.status = "interrupted";
    }

    if (msg.role === "assistant" && msg.text) {
      current.status = msg.streaming ? "interrupted" : "completed";
      setItem(
        current,
        msg.id,
        { case: "agentMessage", value: { text: msg.text } },
        msg.streaming ? ItemStatus.INTERRUPTED : ItemStatus.COMPLETED,
        at,
      );
    }

    const updated = timeMs(msg.updated);

    if (updated !== undefined) current.endedMs = updated;

    next++;
    read += BigInt(size);
  }

  close();

  return create(ImportPageSchema, { turns, nextCursor: String(next), bytesRead: read, done: true });
}
