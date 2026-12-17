import { runDatabase } from "../database-runner.ts";
import { choiceCall, threadChoice, answerReceipt } from "./thread-answer.ts";
import type { BotRuntimeOptions, BotsRuntime } from "./runtime.ts";
import { turnCatalog } from "./policy.ts";
import { botConfiguration } from "./store-views.ts";
import { runToolCall, WAITING } from "./turn-steps.ts";
import type { BotTurn } from "./types.ts";

/**
 * A continuation of an approved parked card runs that call first, through the regular tool path, and gives the
 * model its result in the turn input. Returns the input the model reads.
 */
export async function runParkedApproval(
  runtime: BotsRuntime,
  options: BotRuntimeOptions,
  turn: BotTurn,
  abort: AbortController,
): Promise<string> {
  if (turn.handoff_configuration || !turn.client_request_id.startsWith("parked:")) return turn.input;
  const card = await runDatabase(options.runtime, threadChoice(turn));

  if (!card && !turn.resume_approval_id) return turn.input;

  const requested = turn.resume_approval_id
    ? await runtime.run((s) => s.resumeCall(turn))
    : card && (await runDatabase(options.runtime, choiceCall(options.userId, turn, card)));

  if (!requested) {
    if (!card) return turn.input;
    // A restart after a full-access dispatch may find an already-answered interaction.
    const receipt = await runDatabase(options.runtime, answerReceipt(turn, "choice_" + card.id));

    return runtime.run((s) => s.resumeResult(turn, receipt));
  }

  const config = botConfiguration(await runtime.run((s) => s.owned(options.userId, turn.bot_id)));
  const access = await runtime.run((s) => s.memoryAccess(options.userId, turn));
  const { tools } = await turnCatalog(options, config, turn, access, true);
  const step = { options, run: runtime.run.bind(runtime) };
  const result = await runToolCall(step, turn, abort, tools, requested);

  if (card) {
    const read = () => runDatabase(options.runtime, answerReceipt(turn, requested.id));
    let receipt = await read();

    // A committed outbox entry alone does not mean the worker received the answer.
    for (let i = 0; i < 10 && receipt.delivery === "queued"; i++) {
      abort.signal.throwIfAborted();
      await Bun.sleep(100);
      receipt = await read();
    }

    return runtime.run((s) => s.resumeResult(turn, receipt));
  }

  return runtime.run((s) => s.resumeResult(turn, result === WAITING ? { error: "Not run" } : result));
}
