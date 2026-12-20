import { useMemo } from "react";
import { bots } from "@canopy/contracts";
import { botChatStep } from "@canopy/client-state/bot-chat-activity";
import { botParticipant } from "@canopy/domain/bot-chat";
import { stateForStatus } from "@canopy/ui/mascot-expression";

function currentActivity(conversation: bots.BotConversation | undefined, waiting: boolean) {
  if (!conversation) return;

  const activity = conversation.chatActivity;

  if (activity != null && activity !== bots.BotChatActivity.UNSPECIFIED) return botChatStep(activity);

  // Older gateways only send the working flag and a status line.
  if (!conversation.working && !conversation.statusLine) return;
  const label = conversation.statusLine || (waiting ? "Waiting for you" : "Typing…");
  const state = waiting ? "waiting" : stateForStatus(label);

  return { label, state, active: state === "working" || state === "typing" };
}

function useChatActivity(bot: bots.Bot | undefined, step: ReturnType<typeof currentActivity>) {
  const { label, state, active } = step ?? {};

  return useMemo(
    () => (bot && label && state ? { bot: botParticipant(bot), text: label, state, active: !!active } : undefined),
    [bot, label, state, active],
  );
}

export function desktopStatus(computer: string, app = "") {
  return app ? `Using ${computer} · ${app}` : `Working on ${computer}`;
}

export function useBotChatStatus(conversation: bots.BotConversation | undefined, waiting: boolean, enabled: boolean) {
  const previewTurns = useMemo(
    () => (enabled ? (conversation?.previewTurns.slice(0, 4).filter((t) => t.threadId && t.turnId) ?? []) : []),
    [conversation?.previewTurns, enabled],
  );

  const desktopTasks = previewTurns.filter((turn) => turn.desktopComputer.trim());
  const first = desktopTasks[0];
  const step = currentActivity(conversation, waiting);

  const activity = useChatActivity(
    conversation?.bot,
    first && conversation?.chatActivity === bots.BotChatActivity.WAITING_FOR_THREAD_RESULT ? undefined : step,
  );

  const summary =
    first && (desktopTasks.length > 1 ? `${desktopTasks.length} desktop tasks` : desktopStatus(first.desktopComputer));

  return {
    previewTurns,
    activity,
    detailsActivity: activity?.text ?? summary,
    activityState: activity?.state ?? (first ? "working" : undefined),
  };
}
