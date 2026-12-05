import { create } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { AgentToolResultSchema, type AgentToolCall } from "@canopy/contracts";
import { BOT_PROJECT_ROOMS_CAPABILITY } from "@canopy/domain/release/protocol";
import type { JsonObject } from "@canopy/domain";
import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { consultRoomJob, postRoomQuestion, readRoomAnswer, readRoomHistoryPage, roomJobContext } from "./execution.ts";
import { jobById, jobScope, transaction, invalid } from "./access.ts";
import { roomMaterialReadsCurrent } from "./room-material-access.ts";
import { noteRoomAction } from "./activity.ts";
import { roomToolCatalog } from "./harness-command.ts";
import { delegateRoomThread } from "./thread-delegation.ts";
import { readRoomMaterial } from "../bots/room-material-tool.ts";
import { isSqlite } from "../store/storage-sql.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { coreState } from "../core/core-context.ts";
import type { GatewayCore } from "../core/core.ts";

const argsFromJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.JsonObject));

const questionArgs = Schema.decodeUnknownOption(Schema.Struct({ text: Schema.String }), { onExcessProperty: "error" });

const consultArgs = Schema.decodeUnknownOption(
  Schema.Struct({ requests: Schema.Array(Schema.Struct({ botId: Schema.String, question: Schema.String })) }),
  { onExcessProperty: "error" },
);

const historyArgs = Schema.decodeUnknownOption(
  Schema.Struct({
    offset: Schema.optionalKey(
      Schema.Number.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
      ),
    ),
  }),
  { onExcessProperty: "error" },
);

function assignment(owner: string, id: string, threadId: string) {
  return SqlClient.SqlClient.use((sql) =>
    !isSqlite(sql)
      ? Effect.succeed(undefined)
      : sql<{ bot_id: string; worker_id: string; enabled: number }>`
  SELECT j.bot_id,h.worker_id,(w.revoked_at IS NULL AND w.archived_at IS NULL) AS enabled FROM bot_room_jobs j
  JOIN bot_rooms r ON r.id=j.room_id LEFT JOIN bot_room_harness_runs h ON h.job_id=j.id LEFT JOIN workers w ON w.id=h.worker_id
  WHERE j.id=${id} AND r.owner_user_id=${owner}
  UNION ALL SELECT '', '', 0 FROM bot_room_thread_delegations d
   JOIN threads t ON t.id=d.thread_id JOIN turns u ON u.id=d.turn_id AND u.thread_id=t.id
   WHERE t.owner_user_id=${owner} AND (u.id=${id} OR (${id}='' AND t.id=${threadId} AND u.status IN ('queued','running')))
  LIMIT 1`.pipe(Effect.map((rows) => rows[0])),
  );
}

function expired(call: AgentToolCall) {
  return call.cancelled || (call.expiresAt && timestampDate(call.expiresAt).getTime() <= Date.now());
}

async function roomToolValue(core: GatewayCore, connection: WorkerConnection, call: AgentToolCall, args: JsonObject) {
  const {
    actions,
    options: { userId: owner },
  } = core[coreState];

  const id = call.turnId;

  // Accepting consultations releases the lead's assignment. Replay its exact durable receipt
  // after reconnect only while the same room and membership still authorize the result.
  if (call.toolName === "consult_room_bots") {
    const parsed = Option.getOrUndefined(consultArgs(args));

    if (!parsed) throw new Error("Invalid consultation");

    const discussion = await actions.run(
      transaction((sql) =>
        Effect.gen(function* () {
          const job = yield* jobById(sql, owner, id);
          const { d } = yield* jobScope(sql, owner, job);

          if (job.role !== "lead" || d.mode !== "consultation" || !(yield* roomMaterialReadsCurrent(sql, owner, id)))
            return yield* invalid("Consultations are unavailable.");

          return yield* consultRoomJob(owner, id, call.callId, d.id, parsed.requests);
        }),
      ),
    );

    return { discussion_id: discussion, status: "accepted" };
  }

  const context = await actions.run(roomJobContext(owner, id));

  if (!roomToolCatalog(context).some((t) => t.name === call.toolName)) throw new Error("Unavailable tool");

  switch (call.toolName) {
    case "read_room_material":
      return actions.run(SqlClient.SqlClient.use((sql) => readRoomMaterial(sql, owner, id, call.callId, args)));
    case "read_room_history": {
      const parsed = Option.getOrUndefined(historyArgs(args));

      if (!parsed) throw new Error("Invalid page");
      const page = await actions.run(readRoomHistoryPage(owner, id, parsed.offset ?? 0));

      return { ...page, entries: page.entries.map((e) => ({ ...e, seq: e.seq.toString() })) };
    }

    case "ask_room_owner": {
      const question = Option.getOrUndefined(questionArgs(args));

      if (!question) throw new Error("Invalid question");
      const entry = await actions.run(postRoomQuestion(owner, id, call.callId, question.text));

      while (connection.isOpen && !core.bots.stopping && !expired(call)) {
        const answer = await actions.run(readRoomAnswer(owner, id, entry));

        if (answer) return { entry_id: entry, answer: answer.text };
        await Bun.sleep(250);
      }

      throw new Error("Room question expired");
    }

    case "delegate_room_thread":
      return delegateRoomThread(core, id, call.callId, args);
    default:
      throw new Error("Unavailable tool");
  }
}

export async function handleRoomTool(core: GatewayCore, connection: WorkerConnection, call: AgentToolCall) {
  if (!call.turnId && !call.threadId) return;

  const {
    actions,
    options: { userId: owner },
  } = core[coreState];

  const binding = await actions.run(assignment(owner, call.turnId, call.threadId));

  if (!binding) return;

  const denied = () =>
    create(AgentToolResultSchema, {
      callId: call.callId,
      isError: true,
      content: "This tool is unavailable for the current room assignment.",
    });

  if (
    expired(call) ||
    !binding.enabled ||
    !call.callId ||
    call.connectorAccountId ||
    binding.worker_id !== connection.workerId ||
    binding.bot_id !== call.botId ||
    call.botId !== call.threadId ||
    !connection.hello.capabilities.includes(BOT_PROJECT_ROOMS_CAPABILITY) ||
    core.link.connections.get(connection.workerId) !== connection
  )
    return denied();
  const args = Option.getOrUndefined(argsFromJson(call.argumentsJson));

  if (!args) return denied();

  try {
    const value = await roomToolValue(core, connection, call, args);
    const content = JSON.stringify(value);
    await actions.run(SqlClient.SqlClient.use((sql) => noteRoomAction(sql, owner, call.turnId, call.toolName)));

    return create(AgentToolResultSchema, { callId: call.callId, content, resultJson: content });
  } catch {
    return denied();
  }
}
