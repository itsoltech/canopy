import {
  interruptPendingPreparations,
  recordPreparationFailure,
  saveWorktreePlacement,
} from "../store/worktree-preparation.ts";
import { createHash } from "node:crypto";
import { toBinary } from "@bufbuild/protobuf";
import { ui, type SandboxProfileBinding } from "@canopy/contracts";
import { toConnectError } from "../api/ui-errors.ts";
import type { ThreadRow } from "../store/index.ts";
import type { ThreadAgentRoleSnapshot } from "../store/thread-agent-role.ts";
import type { ThreadCreationSource } from "../store/threads-store.ts";
import { coreBroadcastThread, coreRun } from "./core-broadcast.ts";
import { coreState, InvalidError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

interface Flight {
  fingerprint: string;
  result: Promise<ui.Thread>;
}

const flights = new WeakMap<GatewayCore, Map<string, Flight>>();

export async function singleCreation(
  core: GatewayCore,
  input: ui.CreateThreadRequest,
  start: (fingerprint: string) => Promise<ui.Thread>,
  join: () => void,
) {
  const id = input.clientRequestId;
  const fingerprint = createHash("sha256").update(toBinary(ui.CreateThreadRequestSchema, input)).digest("hex");
  const active = flights.get(core) ?? new Map<string, Flight>();
  const previous = active.get(id);

  if (previous) {
    if (previous.fingerprint !== fingerprint)
      throw new InvalidError("This request already contains a different message.");

    join();

    return previous.result;
  }

  const result = start(fingerprint);
  active.set(id, { fingerprint, result });
  flights.set(core, active);

  try {
    return await result;
  } finally {
    active.delete(id);
  }
}

export async function reserveWorktreeThread(
  core: GatewayCore,
  request: ui.CreateThreadRequest,
  fingerprint: string,
  sandboxProfile?: SandboxProfileBinding,
  role?: ThreadAgentRoleSnapshot,
  source?: ThreadCreationSource,
) {
  const row = await coreRun(core, (s) =>
    s.createThread(
      core[coreState].options.userId,
      request,
      undefined,
      undefined,
      undefined,
      fingerprint,
      undefined,
      sandboxProfile,
      role,
      source,
    ),
  );

  if (row.preparation_fingerprint !== fingerprint)
    throw new InvalidError("This request already belongs to another thread.");

  await coreBroadcastThread(core, row.id);

  return row;
}

/** Called inside the transaction that also records the first message and the worker outbox command. */
export async function finishWorktreePlacement(core: GatewayCore, pending: ThreadRow, request: ui.CreateThreadRequest) {
  const { actions } = core[coreState];

  const updated = await actions.run(saveWorktreePlacement(pending, request));

  if (!updated.length) throw new InvalidError("The thread or its workspace is no longer available.");

  return coreRun(core, (s) => s.thread(pending.id));
}

export async function failWorktreePreparation(core: GatewayCore, pending: ThreadRow, cause: unknown) {
  const detail = toConnectError(cause).rawMessage;

  const changed = await core[coreState].actions.run(recordPreparationFailure(pending, detail));

  if (changed.length) await coreBroadcastThread(core, pending.id);
}

/** A gateway restart lost the Git query. Keep its thread visible and leave the unsent draft intact. */
export async function settleInterruptedWorktreePreparations(core: GatewayCore) {
  const { actions, options } = core[coreState];
  await actions.run(interruptPendingPreparations(options.userId));
}
