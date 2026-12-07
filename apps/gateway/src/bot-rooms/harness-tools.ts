import { create } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { AgentToolResultSchema, type AgentToolCall } from "@canopy/contracts";
import { readCommand, type StoredCommand } from "@canopy/db/stored-command";
import {
  BOT_ROOMS_CAPABILITY,
  BOT_ROOM_MEMBERS_CAPABILITY,
  BOT_ROOM_REPLIES_CAPABILITY,
} from "@canopy/domain/release/protocol";
import type { JsonObject } from "@canopy/domain";
import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import {
  consultRoomJob,
  postRoomQuestion,
  readRoomAnswer,
  readRoomHistoryPage,
  requestRoomReply,
  roomJobContext,
} from "./execution.ts";
import { maxRoomMembers } from "./membership.ts";
import { jobById, jobScope, transaction, invalid } from "./access.ts";
import { roomMaterialReadsCurrent } from "./room-material-access.ts";
import { noteRoomAction } from "./activity.ts";
import { addMembersForJob } from "./bot-management.ts";
import { commandToolColumn } from "../store/command-tools.ts";
import { roomToolCatalog } from "./harness-command.ts";
import { delegateRoomThread } from "./thread-delegation.ts";
import { readRoomMaterial } from "../bots/room-material-tool.ts";
import { isSqlite } from "../store/storage-sql.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { coreState } from "../core/core-context.ts";
import type { GatewayCore } from "../core/core.ts";

const argsFromJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.JsonObject));

const questionArgs = Schema.decodeUnknownOption(Schema.Struct({ text: Schema.String }), { onExcessProperty: "error" });

const memberArgs = Schema.decodeUnknownOption(Schema.Struct({ members: Schema.Array(Schema.String) }), {
  onExcessProperty: "error",
});

const replyArgs = Schema.decodeUnknownOption(Schema.Struct({ bot_ids: Schema.Array(Schema.String) }), {
  onExcessProperty: "error",
});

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

// A worker sends cancellation in a second frame while the initial call is waiting for the owner.
const pendingInvites = new WeakMap<
  WorkerConnection,
  Map<
    string,
    {
      call: AgentToolCall;
      result: ReturnType<typeof runRoomTool>;
    }
  >
>();

const cancelledInvites = new WeakSet<AgentToolCall>();

function expired(call: AgentToolCall) {
  return (
    call.cancelled ||
    cancelledInvites.has(call) ||
    (call.expiresAt && timestampDate(call.expiresAt).getTime() <= Date.now())
  );
}

function inviteGroupMembers(owner: string, connection: WorkerConnection, call: AgentToolCall, args: JsonObject) {
  const members = Option.getOrUndefined(memberArgs(args))?.members;
  const epoch = connection.registrationEpoch;

  if (
    !members?.length ||
    members.length > maxRoomMembers ||
    epoch === undefined ||
    !connection.hello.capabilities.includes(BOT_ROOM_MEMBERS_CAPABILITY)
  )
    return invalid("Group invitations are unavailable.");

  return transaction((sql) =>
    Effect.gen(function* () {
      // The original catalog fences older assignments even after a worker upgrade. The helper
      // validates the owner's live grant, or returns its minimal receipt after a successful invite.
      const [stored] = yield* sql<StoredCommand>`SELECT c.payload,${commandToolColumn(sql)} AS tool_payload
        FROM bot_room_harness_runs h JOIN worker_commands c ON c.id=h.command_id AND c.worker_id=h.worker_id
        JOIN worker_connections l ON l.worker_id=h.worker_id JOIN workers w ON w.id=h.worker_id
        WHERE h.job_id=${call.turnId} AND h.worker_id=${connection.workerId} AND h.journal_id=${connection.hello.journalId}
          AND l.epoch=${epoch.toString()} AND w.archived_at IS NULL AND w.revoked_at IS NULL
          AND (w.owner_user_id IS NULL OR w.owner_user_id=${owner}) AND c.delivered_epoch>0`;

      const kind = stored && readCommand(stored).kind;

      if (
        expired(call) ||
        !connection.isOpen ||
        kind?.case !== "runBotTurn" ||
        kind.value.room?.workId !== call.turnId ||
        kind.value.botId !== call.botId ||
        !kind.value.tools.some((tool) => tool.name === call.toolName)
      )
        return yield* invalid("Group invitations are unavailable.");

      return yield* addMembersForJob(owner, call.turnId, members, call.callId);
    }),
  );
}

async function waitForRoomAnswer(core: GatewayCore, connection: WorkerConnection, call: AgentToolCall, entry: string) {
  const {
    actions,
    options: { userId: owner },
  } = core[coreState];

  while (connection.isOpen && !core.bots.stopping && !expired(call)) {
    const answer = await actions.run(readRoomAnswer(owner, call.turnId, entry));

    if (answer) return answer.text;
    await Bun.sleep(250);
  }

  throw new Error("Group question expired");
}

async function roomToolValue(core: GatewayCore, connection: WorkerConnection, call: AgentToolCall, args: JsonObject) {
  const {
    actions,
    options: { userId: owner },
  } = core[coreState];

  const id = call.turnId;

  if (call.toolName === "add_group_members") {
    const invite = () => actions.run(inviteGroupMembers(owner, connection, call, args));
    let result = await invite();

    if ("pending_entry_id" in result) {
      await waitForRoomAnswer(core, connection, call, result.pending_entry_id);
      result = await invite();

      if ("pending_entry_id" in result) throw new Error("The invitation is awaiting confirmation.");
    }

    return result;
  }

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

  const capabilities = {
    memberInvites: connection.hello.capabilities.includes(BOT_ROOM_MEMBERS_CAPABILITY),
    roomReplies: connection.hello.capabilities.includes(BOT_ROOM_REPLIES_CAPABILITY),
  };

  if (!roomToolCatalog(context, capabilities).some((t) => t.name === call.toolName))
    throw new Error("Unavailable tool");

  switch (call.toolName) {
    case "read_room_material":
      return actions.run(SqlClient.SqlClient.use((sql) => readRoomMaterial(sql, owner, id, call.callId, args)));
    case "read_room_history": {
      const parsed = Option.getOrUndefined(historyArgs(args));

      if (!parsed) throw new Error("Invalid page");
      const page = await actions.run(readRoomHistoryPage(owner, id, parsed.offset ?? 0));

      return { ...page, entries: page.entries.map((e) => ({ ...e, seq: e.seq.toString() })) };
    }

    case "request_room_reply": {
      const parsed = Option.getOrUndefined(replyArgs(args));

      if (!parsed) throw new Error("Invalid reply request");

      return actions.run(requestRoomReply(owner, id, call.callId, parsed.bot_ids));
    }

    case "ask_room_owner": {
      const question = Option.getOrUndefined(questionArgs(args));

      if (!question) throw new Error("Invalid question");
      const entry = await actions.run(postRoomQuestion(owner, id, call.callId, question.text));

      return { entry_id: entry, answer: await waitForRoomAnswer(core, connection, call, entry) };
    }

    case "delegate_room_thread":
      return delegateRoomThread(core, id, call.callId, args);
    default:
      throw new Error("Unavailable tool");
  }
}

export async function handleRoomTool(core: GatewayCore, connection: WorkerConnection, call: AgentToolCall) {
  if (call.toolName !== "add_group_members" || !call.botId || call.threadId !== call.botId || call.connectorAccountId)
    return runRoomTool(core, connection, call);

  const key = JSON.stringify([call.turnId, call.botId, call.callId]);
  let pending = pendingInvites.get(connection);

  if (!pending) {
    pending = new Map();
    pendingInvites.set(connection, pending);
  }

  const original = pending.get(key);

  if (call.cancelled) {
    if (original) cancelledInvites.add(original.call);

    return runRoomTool(core, connection, call);
  }

  if (original) {
    if (original.call.argumentsJson === call.argumentsJson) return original.result;

    return create(AgentToolResultSchema, {
      callId: call.callId,
      isError: true,
      content: "The invitation changed while waiting for confirmation.",
    });
  }

  const result = runRoomTool(core, connection, call);
  pending.set(key, { call, result });

  try {
    return await result;
  } finally {
    pending.delete(key);
  }
}

async function runRoomTool(core: GatewayCore, connection: WorkerConnection, call: AgentToolCall) {
  if (!call.turnId && !call.threadId) return;

  const {
    actions,
    options: { userId: owner },
  } = core[coreState];

  const binding = await actions.run(assignment(owner, call.turnId, call.threadId));

  if (!binding) return;

  const denied = (content = "This tool is unavailable for the current group assignment.") =>
    create(AgentToolResultSchema, {
      callId: call.callId,
      isError: true,
      content,
    });

  if (
    expired(call) ||
    !binding.enabled ||
    !call.callId ||
    call.connectorAccountId ||
    binding.worker_id !== connection.workerId ||
    binding.bot_id !== call.botId ||
    call.botId !== call.threadId ||
    !connection.hello.capabilities.includes(BOT_ROOMS_CAPABILITY) ||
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
    if (call.toolName === "add_group_members")
      return denied(
        "The invitation could not be confirmed. Wait for a new owner request with the exact bot names or IDs.",
      );

    if (call.toolName === "request_room_reply")
      return denied(
        "Could not schedule follow-up replies. Pass 1 to 4 other current group members using their exact botId from members.",
      );

    return denied();
  }
}
