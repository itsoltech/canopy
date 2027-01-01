import { Invalid } from "../store/errors.ts";
import type { BotDatabaseRuntime } from "./ports.ts";
import type { BotRuntimeOptions } from "./runtime-options.ts";

interface DesktopRule {
  botId: string;
  ruleId: string;
}

interface PendingDesktop extends DesktopRule {
  owner: string;
  controller: AbortController;
}

// A reply may be using several computers. Cancelling a saved grant must leave
// the turn, its other approvals and unrelated installations running.
const pending = new WeakMap<BotDatabaseRuntime, Set<PendingDesktop>>();

export function watchDesktopRule(
  { runtime, userId }: BotRuntimeOptions,
  rule: DesktopRule,
  turn: AbortSignal | undefined,
) {
  const active = pending.get(runtime) ?? new Set<PendingDesktop>();
  const controller = new AbortController();
  const call = { ...rule, owner: userId, controller };
  active.add(call);
  pending.set(runtime, active);

  return {
    signal: turn ? AbortSignal.any([turn, controller.signal]) : controller.signal,
    [Symbol.dispose]() {
      active.delete(call);
    },
  };
}

export function revokeDesktopRule({ runtime, userId }: BotRuntimeOptions, { botId, ruleId }: DesktopRule) {
  for (const call of pending.get(runtime) ?? []) {
    if (call.owner === userId && call.botId === botId && call.ruleId === ruleId)
      call.controller.abort(new Invalid("Desktop access needs approval for this bot and computer."));
  }
}
