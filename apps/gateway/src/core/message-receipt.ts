import { readMessageReceipt, saveMessageReceipt, type AdmissionState } from "../store/message-receipt.ts";
import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { lockThreadsModule } from "../store/thread-module-admission.ts";
import { moduleDisabledMessage } from "../store/module-access.ts";
import { coreState, InvalidError } from "./core-context.ts";
import { SteerStore, toUiSteer, toUiTurn } from "../store/index.ts";
import { coreRun } from "./core-broadcast.ts";
import type { GatewayCore } from "./core.ts";

export interface MessageResponse {
  turn?: ui.Turn;
  steer?: ui.Steer;
  goal?: ui.Goal;
}

/**
 * Checks first, without a lock or a held connection. Then one short transaction locks the thread, checks the
 * receipt and commits the admission with its receipt. Worker and linked delivery follow the commit (outbox),
 * so retries replay the admission even if a turn ends during the first send (docs/threads.md).
 */
export async function messageReceipt<P extends { replay?: MessageResponse | undefined }>(
  core: GatewayCore,
  request: ui.SendMessageRequest,
  send: {
    requestDigest?: string;
    prepare: () => Promise<P>;
    admit: (prepared: P, state: AdmissionState) => Promise<MessageResponse>;
  },
): Promise<MessageResponse> {
  const { actions } = core[coreState];
  let prepared: P;

  try {
    prepared = await send.prepare();
  } catch (error) {
    // A retry of an admitted message (e.g. to a thread archived since) replays it; another owner gets NotFound.
    const { replay } = await receipt(core, request, false, send.requestDigest);

    if (replay) return replay;
    throw error;
  }

  if (prepared.replay) return prepared.replay;

  return actions.transaction(async () => {
    const { replay, state } = await receipt(core, request, true, send.requestDigest);

    if (replay) return replay;
    const response = await send.admit(prepared, state);

    if (request.clientRequestId)
      await actions.run(
        saveMessageReceipt(
          request.threadId,
          request.clientRequestId,
          toBinary(ui.SendMessageResponseSchema, create(ui.SendMessageResponseSchema, response)),
        ),
      );

    return response;
  });
}

/** The owner's thread (locked for admission): its admission state and the replay of a stored receipt. */
async function receipt(
  core: GatewayCore,
  request: ui.SendMessageRequest,
  lock: boolean,
  requestDigest?: string,
): Promise<{ replay?: MessageResponse; state: AdmissionState }> {
  const { actions, options } = core[coreState];

  const { state, response } = await actions.run(
    Effect.gen(function* () {
      if (lock && !(yield* lockThreadsModule(options.userId)))
        return yield* Effect.fail(new InvalidError(moduleDisabledMessage("threads")));

      return yield* readMessageReceipt(options.userId, request.threadId, request.clientRequestId, lock);
    }),
  );

  if (!response) return { state };
  const turn = await coreRun(core, (s) => s.turnByClientRequest(request.threadId, request.clientRequestId));
  checkRequestDigest(turn?.provider_switch?.requestDigest, requestDigest);

  return { state, replay: await replay(core, request, fromBinary(ui.SendMessageResponseSchema, response)) };
}

/** The receipt fixes admission, while delivery/execution can advance after the response was lost. */
async function replay(
  core: GatewayCore,
  request: ui.SendMessageRequest,
  result: ui.SendMessageResponse,
): Promise<MessageResponse> {
  if (result.steer) {
    const steer = await core[coreState].actions.run(
      SteerStore.use((s) => s.byClientRequest(request.threadId, request.clientRequestId)),
    );

    if (steer) return { steer: toUiSteer(steer) };
  }

  if (result.turn) {
    const turn = await coreRun(core, (s) => s.turnByClientRequest(request.threadId, request.clientRequestId));

    if (turn) return { turn: toUiTurn(turn) };
  }

  return {
    ...(result.turn && { turn: result.turn }),
    ...(result.steer && { steer: result.steer }),
    ...(result.goal && { goal: result.goal }),
  };
}

export function checkRequestDigest(stored: string | undefined, sent: string | undefined) {
  if (stored !== sent) throw new InvalidError("This request ID was already used for a different message or agent.");
}

export type { AdmissionState } from "../store/message-receipt.ts";
