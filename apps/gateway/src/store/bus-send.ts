import { attachmentPath, attachmentsNote } from "@canopy/domain";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { insertCall, node, queueTurn, thread } from "./agent-bus-queries.ts";
import { inputJson, type TurnInput } from "./agent-bus-types.ts";
import { bindTurnAttachments, insertAttachment, storedAttachment, workerAttachmentRoot } from "./attachments.ts";
import { waitingForMessage } from "./bus-messages.ts";
import type { BusThreadStore } from "./bus-threads.ts";
import { Invalid } from "./errors.ts";
import { claimMessageTransfer, lockImageSource, type MessageFileTransfer } from "./image-publications.ts";
import { lockedOwnerModule, moduleDisabledMessage } from "./module-access.ts";
import type { ThreadRow } from "./rows.ts";
import { rowLock } from "./storage-sql.ts";
import { threadSandbox } from "./thread-sandbox.ts";

/** Recheck both endpoints after the worker read, before any file becomes visible to the recipient. */
function storeFiles(sql: SqlClient.SqlClient, transfer: MessageFileTransfer, target: ThreadRow) {
  return Effect.gen(function* () {
    const { input, lease, files } = transfer;
    yield* lockImageSource(sql, input);
    const sender = yield* thread(sql, input.source.threadId);

    if (
      sender.rewind_pending_id ||
      target.rewind_pending_id ||
      target.archived_at ||
      target.owner_user_id !== input.ownerId ||
      target.memory_audience !== sender.memory_audience
    )
      return yield* Effect.fail(new Invalid("This thread is unavailable."));

    const destination = target.worker_id && (yield* workerAttachmentRoot(sql, target.worker_id));

    if (!destination || !destination.root)
      return yield* Effect.fail(new Invalid("The receiving worker cannot take attachments yet."));

    yield* claimMessageTransfer(sql, input.source.callId, lease);

    return yield* Effect.forEach(files, (load) =>
      Effect.gen(function* () {
        const file = yield* Effect.try({
          try: load,
          catch: () => new Invalid("The attachment could not be read. Send the files again."),
        });

        const row = yield* insertAttachment(sql, { ownerUserId: input.ownerId, ...file });

        return storedAttachment(row, attachmentPath(destination.root, destination.os, target.id, row.id, row.name));
      }),
    );
  });
}

export const sendBusMessage = (
  sql: SqlClient.SqlClient,
  { source, caller, args, hops, transfer }: Parameters<BusThreadStore["send"]>[0],
) =>
  sql.withTransaction(
    Effect.gen(function* () {
      if (!(yield* lockedOwnerModule(sql, caller.owner_user_id, "threads")))
        return yield* Effect.fail(new Invalid(moduleDisabledMessage("threads")));
      yield* sql`SELECT id FROM threads WHERE id = ${args.thread_id} ${rowLock(sql)}`;
      const notify = args.notify ?? true;
      yield* insertCall(sql, { source, tool: "send_message", args, status: "completed", hops, notify });
      // From another tree (any thread of the same owner, like the user writing there): the target learns who wrote.
      const target = yield* thread(sql, args.thread_id);
      const attachments = transfer ? yield* storeFiles(sql, transfer, target) : [];
      const receipt = attachments.length ? { attachment_count: attachments.length } : {};
      const outside = target.root_thread_id !== caller.root_thread_id;
      const ancestor = node(caller).ancestorIds.includes(target.id);
      const descendant = node(target).ancestorIds.includes(caller.id);

      const running = (yield* sql<{ id: string }>`SELECT id FROM turns
        WHERE thread_id = ${target.id} AND status = 'running' LIMIT 1`)[0];

      const waiting = running && !transfer && (yield* waitingForMessage(sql, target.id, running.id, caller.id));

      const steer =
        running &&
        !waiting &&
        !threadSandbox(target) &&
        (args.delivery === "steer" || ((ancestor || descendant) && args.delivery !== "queue"));

      const input: TurnInput = {
        attachments: attachments.length ? attachments : undefined,
        note:
          (attachments.length ? attachmentsNote(attachments, false, "agent") + "\n" : "") +
          `[canopy] Message from the thread "${caller.title}" (thread_id: ${caller.id})` +
          (outside
            ? `, an agent outside your thread tree${notify ? "; your final message of this turn is reported back to it" : ""}`
            : "") +
          `, sent at ${new Date().toISOString()}${running && !steer ? ", queued while your previous turn was running" : ""}:`,
        message: args.prompt,
      };

      if (steer) {
        // The call reports the turn once the message is in it (Ingest binds target_turn_id), or the turn it
        // falls back to.
        yield* bindTurnAttachments(sql, caller.owner_user_id, target.id, running.id, attachments);
        const steerId = Bun.randomUUIDv7();
        yield* sql`
              INSERT INTO turn_steers (id, thread_id, turn_id, input, agent_call_id, hops)
              VALUES (${steerId}, ${target.id}, ${running.id}, ${inputJson(input)}, ${source.callId}, ${hops})`;

        const result = {
          thread_id: target.id,
          turn_id: running.id,
          ...receipt,
          delivery: "steer",
          note: "The message joins the turn that is running now. If that turn ends first, it runs as the next turn instead.",
        };

        yield* sql`
              UPDATE agent_bus_calls SET target_thread_id = ${target.id}, result = ${JSON.stringify(result)}
               WHERE id = ${source.callId}`;

        return { steerId, result };
      }

      const turn = yield* queueTurn(sql, {
        threadId: target.id,
        input,
        trigger: "agent_bus",
        callId: source.callId,
        hops,
      });

      yield* bindTurnAttachments(sql, caller.owner_user_id, target.id, turn.id, attachments);

      const result = {
        ...receipt,
        thread_id: target.id,
        turn_id: turn.id,
        ...(waiting
          ? {
              delivery: "queue",
              note: "The waiting thread receives this message through wait_threads; otherwise it remains queued.",
            }
          : args.delivery === "steer" && {
              delivery: "queue",
              note: threadSandbox(target)
                ? "Messages for a thread with a sandbox profile run in its next turn."
                : "No turn is running there: the message runs as the next turn.",
            }),
      };

      yield* sql`
            UPDATE agent_bus_calls SET target_thread_id = ${target.id}, target_turn_id = ${turn.id}, result = ${JSON.stringify(result)}
             WHERE id = ${source.callId}`;

      return { turn, result };
    }),
  );
