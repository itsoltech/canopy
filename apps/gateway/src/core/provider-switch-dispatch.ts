import { CommandResultSchema, type Command, type CommandResult } from "@canopy/contracts";
import { create } from "@bufbuild/protobuf";
import { THREAD_PROVIDER_SWITCH_CAPABILITY } from "@canopy/domain/release/protocol";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { GatewayStore, QueueStore, type ThreadRow, type TurnRow } from "../store/index.ts";
import { completeProviderSwitch, prepareProviderSwitch } from "../store/provider-switch.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { coreBroadcastThread, coreBroadcastTurn } from "./core-broadcast.ts";
import { coreBroadcastGoal } from "./core-goals.ts";
import { coreDeliver } from "./core-commands.ts";
import { coreState } from "./core-context.ts";
import { requireThreadModule } from "./thread-module-runtime.ts";
import { corePumpQueued } from "./core-work-loop.ts";
import type { GatewayCore } from "./core.ts";

/** Undefined lets the confirmed target start the turn; true leaves it waiting for its ACK. */
export async function advanceProviderSwitch(core: GatewayCore, thread: ThreadRow, turn: TurnRow) {
  const intent = turn.provider_switch;

  if (!intent) return;
  const { actions } = core[coreState];

  const decision = await actions.run(
    QueueStore.use((q) =>
      q.whileHead(
        { ownerUserId: thread.owner_user_id, threadId: thread.id, turnId: turn.id, revision: turn.revision ?? 0 },
        GatewayStore.use((store) =>
          Effect.flatMap(store.thread(thread.id), (current) => prepareProviderSwitch(current, turn, intent)),
        ),
      ),
    ),
  );

  if (!decision) return false;

  if ("error" in decision) {
    await coreBroadcastTurn(core, thread.id, turn.id, "finished");

    return false;
  }

  if ("command" in decision && decision.command) {
    const command = decision.command;

    const deliver = () => {
      void coreDeliver(core, thread.worker_id!, command);
    };

    if (!actions.defer(deliver)) deliver();

    return true;
  }

  if (!decision.ready) return true;

  if (
    thread.provider_binding_id !== turn.id ||
    thread.provider !== intent.provider ||
    (thread.provider_profile_id || "native") !== intent.profileId
  )
    return false;

  return undefined;
}

export function switchCapabilityRefusal(capabilities: readonly string[], command: Command) {
  if (capabilities.includes(THREAD_PROVIDER_SWITCH_CAPABILITY)) return;

  if (
    command.kind.case !== "prepareThreadProvider" &&
    !(command.kind.case === "startTurn" && command.kind.value.priorContext)
  )
    return;

  return create(CommandResultSchema, {
    commandId: command.commandId,
    errorCode: "PROVIDER_SWITCH_UNSUPPORTED",
    errorMessage: "Update this thread's worker to switch agents.",
  });
}

export async function recordPrepared(
  core: GatewayCore,
  connection: WorkerConnection,
  command: Command,
  result: CommandResult,
) {
  const kind = command.kind;

  if (kind.case !== "prepareThreadProvider") return;
  const source = kind.value.source;

  if (!source) return;
  const { actions } = core[coreState];

  if (result.ok) {
    if (connection.hasUnpersistedEvents(source.threadId)) return command;
    const through = result.preparedThreadProvider?.sourceJournalSeq;

    if (
      through &&
      !(await actions.run(
        SqlClient.SqlClient.use((sql) =>
          sql`SELECT 1 FROM worker_journal_cursors
      WHERE worker_id=${connection.workerId}::uuid AND journal_id=${connection.hello.journalId}
      AND thread_id=${source.threadId}::uuid AND acked_seq>=${through}`.pipe(Effect.map((rows) => rows.length > 0)),
        ),
      ))
    )
      return command;
  }

  await actions.transaction(async () => {
    await requireThreadModule(core);

    const completed = await actions.run(
      completeProviderSwitch(command.commandId, kind.value, result, {
        owner: core[coreState].options.userId,
        workerId: connection.workerId,
      }),
    );

    if (!completed) return;

    await coreBroadcastGoal(core, completed.threadId);
    await coreBroadcastTurn(core, completed.threadId, completed.turnId, completed.ok ? undefined : "finished");
    await coreBroadcastThread(core, completed.threadId);
    await corePumpQueued(core, completed.threadId);
  });

  return undefined;
}
