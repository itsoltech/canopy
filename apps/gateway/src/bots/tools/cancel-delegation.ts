import { cancelTarget } from "../cancel-delegation.ts";
import { define, object, str, type PlatformTool } from "./shared.ts";

export const cancelDelegationTool: PlatformTool = {
  ...define(
    "cancel_delegation",
    "Threads: stop one active task you delegated from this private chat, including a pending browser handoff. Only on the owner's direct stop request. Use the exact thread_id and original turn_id from the start_thread or queued send_message receipt. In read_bot_operation use target_turn_id, since turn_id there identifies the bot turn. Clarify an ambiguous target. interrupt_requested means the worker still needs to stop. Never claim past actions were undone.",
    object({ thread_id: str, turn_id: str }, ["thread_id", "turn_id"]),
    "Stopping a delegated task",
    ({ host, turn, call }) => host.cancelDelegation(turn, call),
    "approval",
  ),
  async prepare({ host, turn, call }) {
    const target = await host.actions.run(cancelTarget(host.userId, turn, call, false));

    return target.direct
      ? { approvalExempt: true }
      : {
          needsOwnerDecision: true,
          prompt: `Stop the delegated task “${target.title}”?\nThread ${target.threadId}\nThis will also cancel pending requests for this task.`,
        };
  },
};
