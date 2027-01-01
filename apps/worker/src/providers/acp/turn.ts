import {
  ItemStatus,
  TurnEndSource,
  TurnOutcome,
  type ThreadEvent,
  type ThreadSpec,
  type UserInput,
} from "@canopy/contracts";
import { classifyFailure, safeFailureDetail } from "@canopy/domain";
import { sessionSelect, type PromptEvent } from "@canopy/acp";
import type { ThreadEventInit } from "../../journal/index.ts";
import { threadSecretOutputGuard } from "../../runtime/thread-secrets.ts";
import type { TurnSettings } from "../turn-input.ts";
import { TurnAdmissionCancelled } from "../turn-input.ts";
import { acpPrompt } from "./input.ts";
import type { AcpThreadOptions, AcpThreadSession, AcpProvider } from "./thread-types.ts";

function beginTurn(turnId: string, model: string, input: UserInput): ThreadEventInit[] {
  return [
    { turnId, body: { case: "turnStarted", value: { model } } },
    {
      turnId,
      body: {
        case: "itemCompleted",
        value: {
          item: {
            itemId: `${turnId}:input`,
            status: ItemStatus.COMPLETED,
            content: { case: "userMessage", value: { text: input.text, clientId: turnId, mentions: input.mentions } },
          },
        },
      },
    },
  ];
}

async function recordSteer(
  entry: AcpThreadSession,
  mapper: ReturnType<AcpThreadSession["mapper"]>,
  turnId: string,
  steerId: string,
  record: (init: ThreadEventInit) => Promise<ThreadEvent>,
): Promise<void> {
  const pending = entry.steers.get(steerId);

  if (!pending || pending.delivered) return;

  for (const init of mapper.flush()) await record(init);
  await record({
    turnId,
    body: {
      case: "itemCompleted",
      value: {
        item: {
          itemId: `${turnId}:steer:${steerId}`,
          status: ItemStatus.COMPLETED,
          content: {
            case: "userMessage",
            value: { text: pending.input.text, clientId: steerId, mentions: pending.input.mentions },
          },
        },
      },
    },
  });
  pending.delivered = true;
  pending.markDelivered();
}

export async function runAcpTurn(
  provider: AcpProvider,
  options: AcpThreadOptions,
  entry: AcpThreadSession,
  spec: ThreadSpec,
  turnId: string,
  input: UserInput,
  signal: AbortSignal,
  settings?: TurnSettings,
): Promise<void> {
  const mapper = entry.mapper(turnId);
  const record = (init: ThreadEventInit) => options.record(spec.threadId, init);

  const model =
    settings?.model ||
    spec.model ||
    sessionSelect(entry.session, "model")?.currentValue ||
    entry.session.models?.currentModelId ||
    "";

  for (const event of beginTurn(turnId, model, input)) await record(event);

  let reason = "";
  let outcome = TurnOutcome.COMPLETED;
  let errorCode = "";
  let completion: Extract<PromptEvent, { type: "complete" }> | undefined;

  try {
    const prompt = await acpPrompt(
      spec.instructions,
      settings?.connectorNote ? { ...input, text: `${input.text}\n\n${settings.connectorNote}` } : input,
      entry.client.capabilities?.agentCapabilities?.promptCapabilities,
    );

    if (settings?.advisorNote) prompt.unshift({ type: "text", text: settings.advisorNote });

    if (settings?.priorContext) prompt.unshift({ type: "text", text: settings.priorContext });

    if (settings?.habitContext) prompt.push({ type: "text", text: settings.habitContext });

    if (signal.aborted || settings?.canSubmit?.() === false) throw new TurnAdmissionCancelled();

    entry.prompting = true;

    for await (const event of entry.client.prompt(entry.session.sessionId, prompt)) {
      if (event.type === "complete") {
        entry.prompting = false;
        completion = event;

        for (const init of await mapper.complete(event)) await record(init);
      } else if (event.type === "handoff") {
        for (const init of await mapper.handoff(event)) await record(init);
      } else if (event.type === "steered") {
        await recordSteer(entry, mapper, turnId, event.steerId, record);
      } else {
        const update = event.update;

        for (const init of mapper.update(update)) await record(init);
      }
    }

    if (completion?.stopReason === "cancelled") {
      outcome = TurnOutcome.INTERRUPTED;
      reason = `${provider.name} cancelled the turn`;
    } else if (completion?.stopReason !== "end_turn") {
      const known = ["max_tokens", "max_turn_requests", "refusal"];
      const stop = completion?.stopReason ?? "";
      outcome = TurnOutcome.FAILED;
      reason = `${provider.name} stopped: ${known.includes(stop) ? stop : "unknown stop reason"}`;
      errorCode = classifyFailure(reason);
    } else if (options.completionFailure && !signal.aborted) {
      const failure = await options.completionFailure(mapper.lastAgentMessage);

      if (failure) {
        outcome = TurnOutcome.FAILED;
        reason = failure.reason;
        errorCode = failure.errorCode;
      }
    }
  } catch (error) {
    outcome = TurnOutcome.FAILED;
    reason = safeFailureDetail(
      threadSecretOutputGuard(spec.threadId).redact(
        error instanceof Error ? error.message : `${provider.name} CLI failed`,
      ),
    );
    errorCode = classifyFailure(reason);
    await entry.dispose();
  } finally {
    entry.prompting = false;

    if (signal.aborted) {
      outcome = TurnOutcome.INTERRUPTED;
      reason = "interrupted by the user";
      errorCode = "";
    }

    for (const init of mapper.finish(outcome === TurnOutcome.COMPLETED ? ItemStatus.COMPLETED : ItemStatus.INTERRUPTED))
      await record(init);

    for (const pending of entry.steers.values()) pending.markDelivered();
    entry.steers.clear();
    await options.sessionSettled?.(spec, entry.session.sessionId);
    await record({
      turnId,
      body: {
        case: "turnFinished",
        value: {
          outcome,
          reason,
          errorCode,
          source: signal.aborted ? TurnEndSource.USER : TurnEndSource.HARNESS,
          providerTurnRef: entry.session.sessionId,
          ...(mapper.usage.length === 1 && { usage: mapper.usage[0] }),
        },
      },
    });
  }
}
