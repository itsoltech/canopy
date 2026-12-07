import { reconcileRoomWorkspaceTasks } from "./thread-reports.ts";
import {
  BOT_ROOMS_CAPABILITY,
  BOT_ROOM_MEMBERS_CAPABILITY,
  BOT_ROOM_REPLIES_CAPABILITY,
} from "@canopy/domain/release/protocol";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { roomJobAuthority, isDenied } from "./access.ts";
import { roomMaterialReadsCurrent } from "./room-material-access.ts";
import { type RoomJob, activeRoomJobs, claimRoomJobs, settleRoomJob, sweepRoomJobs } from "./execution.ts";
import { roomCommand, roomConfiguration } from "./harness-command.ts";
import { BotStore } from "../bots/store.ts";
import { roomInterruptUnsent } from "../bots/storage.ts";
import { commandEnqueue } from "../store/outbox.ts";
import { databaseNow, isSqlite } from "../store/storage-sql.ts";
import { coreState } from "../core/core-context.ts";
import { coreDeliver } from "../core/core-commands.ts";
import { coreWorkers } from "../core/core-providers.ts";
import { supportsServiceTier } from "../core/service-tier-compatibility.ts";
import type { GatewayCore } from "../core/core.ts";

/** Reconcile from durable jobs on every restart, including Stop committed before the interrupt was sent. */
function roomInterrupts(owner: string) {
  return SqlClient.SqlClient.use((sql) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const stopped = yield* sql<{
          id: string;
          bot_id: string;
          worker_id: string;
          command_id: string;
        }>`SELECT j.id,j.bot_id,h.worker_id,h.command_id
    FROM bot_room_jobs j JOIN bot_room_harness_runs h ON h.job_id=j.id JOIN bot_rooms r ON r.id=j.room_id
    WHERE r.owner_user_id=${owner} AND j.status!='running' AND h.outcome IS NULL AND NOT h.interrupt_sent LIMIT 32`;

        const commands = [];

        for (const job of stopped) {
          yield* sql`UPDATE worker_commands SET status='failed',completed_at=${databaseNow(sql)},result='{"errorCode":"ROOM_CLOSED"}'
        WHERE id=${job.command_id} AND status IN ('pending','delivered')`;

          const command = yield* commandEnqueue(sql)({
            workerId: job.worker_id,
            ttlSeconds: 86400,
            command: { kind: { case: "interruptBotTurn", value: { threadId: job.bot_id, turnId: job.id } } },
          });

          yield* sql`UPDATE bot_room_harness_runs SET interrupt_sent=1 WHERE job_id=${job.id}`;
          commands.push({ command, worker: job.worker_id });
        }

        return commands;
      }),
    ),
  );
}

function reconcileRun(sql: SqlClient.SqlClient, owner: string, id: string) {
  return Effect.gen(function* () {
    const allowed = yield* roomJobAuthority(sql, owner, id).pipe(
      Effect.flatMap(() => roomMaterialReadsCurrent(sql, owner, id)),
      Effect.catchIf(isDenied, () => Effect.succeed(false)),
    );

    if (!allowed) {
      yield* settleRoomJob(owner, id, { status: "cancelled", text: "Group access changed." });

      return true;
    }

    const [existing] = yield* sql<{
      failed: number;
    }>`SELECT (w.revoked_at IS NOT NULL OR w.archived_at IS NOT NULL OR c.status IN ('failed','expired') OR
      (h.journal_id<>'' AND l.bot_journal_id<>'' AND l.bot_journal_id<>h.journal_id AND l.bot_presence_until>${databaseNow(sql)}) OR
      (c.status IN ('pending','delivered') AND c.expires_at <= ${databaseNow(sql)})) AS failed
      FROM bot_room_harness_runs h JOIN workers w ON w.id=h.worker_id JOIN worker_commands c ON c.id=h.command_id LEFT JOIN worker_connections l ON l.worker_id=h.worker_id WHERE h.job_id=${id}`;

    if (existing?.failed)
      yield* settleRoomJob(owner, id, {
        status: "failed",
        text: "The assigned worker could not run this group assignment.",
      });

    return Boolean(existing);
  });
}

async function assignRoomJob(core: GatewayCore, job: RoomJob) {
  const { id, botId, role } = job;

  const {
    actions,
    options: { userId: owner },
  } = core[coreState];

  if (await actions.run(SqlClient.SqlClient.use((sql) => reconcileRun(sql, owner, id)))) return;
  const config = await actions.run(roomConfiguration(owner, botId));
  const workers = await coreWorkers(core);

  const candidates = workers.filter(
    (w) =>
      (!config.workerId || config.workerId === w.id) &&
      w.providerInstances.some((i) => i.harness === config.provider && i.id === config.providerInstance && i.enabled),
  );

  const online = candidates.filter(
    (w) => w.online && core.link.connections.get(w.id)?.hello.capabilities.includes(BOT_ROOMS_CAPABILITY),
  );

  const preferred = online.find((w) => {
    const capabilities = core.link.connections.get(w.id)?.hello.capabilities ?? [];

    if (!supportsServiceTier(capabilities, config.serviceTier)) return false;

    if (role === "opinion")
      return capabilities.includes(BOT_ROOM_MEMBERS_CAPABILITY) && capabilities.includes(BOT_ROOM_REPLIES_CAPABILITY);

    if (role === "lead") return capabilities.includes(BOT_ROOM_MEMBERS_CAPABILITY);

    return role === "reply" && capabilities.includes(BOT_ROOM_REPLIES_CAPABILITY);
  });

  const fallback =
    preferred ??
    online.find((w) => {
      const capabilities = core.link.connections.get(w.id)?.hello.capabilities ?? [];

      return (
        (role === "opinion" || role === "lead") &&
        capabilities.includes(BOT_ROOM_MEMBERS_CAPABILITY) &&
        supportsServiceTier(capabilities, config.serviceTier)
      );
    });

  const worker = fallback ?? online[0];

  if (!worker) {
    if (role === "synthesis" || (config.workerId && (!candidates.length || candidates.some((w) => w.online))))
      await actions.run(
        settleRoomJob(owner, id, {
          status: "failed",
          text: "This assignment needs a worker with group support and the bot's provider enabled.",
        }),
      );

    return;
  }

  if (!supportsServiceTier(core.link.connections.get(worker.id)?.hello.capabilities ?? [], config.serviceTier)) {
    await actions.run(
      settleRoomJob(owner, id, {
        status: "failed",
        text: "The assigned worker does not support the bot's service tier.",
      }),
    );

    return;
  }

  const bound = await actions.run(
    SqlClient.SqlClient.use((sql) =>
      sql.withTransaction(
        Effect.gen(function* () {
          if (yield* reconcileRun(sql, owner, id)) return;

          if (yield* BotStore.use((s) => s.harnessInterruptPending(worker.id, botId))) return;

          if ((yield* sql`SELECT 1 WHERE ${roomInterruptUnsent(sql, sql`${botId}`)}`).length) return;

          const capabilities = core.link.connections.get(worker.id)?.hello.capabilities ?? [];

          const command = yield* roomCommand(owner, id, {
            memberInvites: capabilities.includes(BOT_ROOM_MEMBERS_CAPABILITY),
            roomReplies: capabilities.includes(BOT_ROOM_REPLIES_CAPABILITY),
          });

          const current = yield* roomConfiguration(owner, botId);

          if (
            (current.workerId && current.workerId !== worker.id) ||
            current.provider !== config.provider ||
            current.providerInstance !== config.providerInstance
          )
            return;
          yield* commandEnqueue(sql)({ workerId: worker.id, ttlSeconds: role === "synthesis" ? 300 : 86400, command });

          if (command.kind.case !== "runBotTurn") throw new Error("Missing group harness input");
          const { provider, profileId, model } = command.kind.value;
          yield* sql`INSERT INTO bot_room_harness_runs(job_id,worker_id,command_id,provider,profile_id,model) VALUES(${id},${worker.id},${command.commandId},${provider},${profileId},${model})`;

          return command;
        }),
      ),
    ),
  );

  if (bound) void coreDeliver(core, worker.id, bound);
}

export async function tickBotRooms(core: GatewayCore) {
  const {
    actions,
    options: { userId: owner },
  } = core[coreState];

  const pending = await actions.run(
    SqlClient.SqlClient.use((sql) =>
      isSqlite(sql)
        ? sql`SELECT 1 FROM bot_rooms r JOIN bot_room_jobs j ON j.room_id=r.id LEFT JOIN bot_room_harness_runs h ON h.job_id=j.id
    WHERE r.owner_user_id=${owner} AND (j.status IN ('running','queued','checking') OR h.outcome IS NULL AND h.interrupt_sent=0 OR EXISTS (SELECT 1 FROM bot_room_thread_delegations d WHERE d.job_id=j.id AND NOT d.settled)) LIMIT 1`.pipe(
            Effect.map((rows) => rows.length > 0),
          )
        : Effect.succeed(false),
    ),
  );

  if (!pending) return;
  await reconcileRoomWorkspaceTasks(core);
  await actions.run(sweepRoomJobs(owner));

  for (const { worker, command } of await actions.run(roomInterrupts(owner))) void coreDeliver(core, worker, command);

  if (core.updates.draining || core[coreState].options.relocation?.draining) return;
  await actions.run(claimRoomJobs(owner, 4));

  for (const job of await actions.run(activeRoomJobs(owner))) {
    try {
      await assignRoomJob(core, job);
    } catch (cause) {
      // A room may be stopped between claim and binding. A storage failure remains retryable on the next tick.
      if (!(cause instanceof Error && (cause.name === "Invalid" || cause.name === "NotFound"))) throw cause;
    }
  }
}
