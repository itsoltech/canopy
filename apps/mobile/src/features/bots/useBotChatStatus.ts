import { useMemo } from "react";
import type { PreviewSource } from "../preview/mini-preview";
import { AgentTool, bots } from "@canopy/contracts";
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

export function directPreviewTool(kind: string) {
  if (!kind) return AgentTool.DESKTOP;

  if (kind === "browser") return AgentTool.BROWSER;

  if (kind === "device") return AgentTool.DEVICE;
}

export function automationStatus(turn: bots.BotPreviewTurn, source?: PreviewSource) {
  const direct = !turn.threadId;
  const tool = direct ? directPreviewTool(turn.directTool) : source?.selection.tool;
  const computer = turn.desktopComputer.trim() || source?.computer;
  const app = direct ? turn.desktopApp.trim() : source?.desktopApp;

  if (tool === AgentTool.BROWSER || tool === AgentTool.DEVICE) {
    const browser = tool === AgentTool.BROWSER;
    const heading = browser ? (direct ? "Agent Browser" : "Browser") : app || "Device";
    const label = computer ? `${heading} · ${computer}` : heading;
    let description = label;

    if (direct && computer) {
      if (!app) description = `Working on ${computer}`;
      else description = browser ? `Using Agent Browser on ${computer}` : `Using ${app} via ${computer}`;
    }

    return { tool, heading, computer, label, description };
  }

  const name = app || "Desktop";
  const label = computer ? `${name} · ${computer}` : name;

  if (!computer) return { tool, heading: name, computer, label, description: label };
  const description = app ? `Using ${computer} · ${app}` : `Working on ${computer}`;

  return { tool, heading: app ? `Using ${app}` : "Working on", computer, label, description };
}

function visibleTask(turn: bots.BotPreviewTurn, threadsEnabled: boolean) {
  if (!turn.turnId) return false;

  if (turn.threadId) return threadsEnabled;

  return !!turn.desktopWorkerId && !!turn.desktopComputer.trim() && directPreviewTool(turn.directTool) !== undefined;
}

export function useBotChatStatus(
  conversation: bots.BotConversation | undefined,
  waiting: boolean,
  enabled: boolean,
  threadsEnabled: boolean,
) {
  const previewTurns = useMemo(
    () =>
      enabled ? (conversation?.previewTurns.filter((turn) => visibleTask(turn, threadsEnabled)).slice(0, 4) ?? []) : [],
    [conversation?.previewTurns, enabled, threadsEnabled],
  );

  const tasks = previewTurns.filter((turn) => turn.desktopComputer.trim());
  const first = tasks[0];
  const step = currentActivity(conversation, waiting);

  const activity = useChatActivity(
    conversation?.bot,
    first &&
      ((!first.threadId && !waiting) || conversation?.chatActivity === bots.BotChatActivity.WAITING_FOR_THREAD_RESULT)
      ? undefined
      : step,
  );

  const summary = first && (tasks.length > 1 ? `${tasks.length} tasks` : automationStatus(first).description);

  return {
    previewTurns,
    activity,
    detailsActivity: activity?.text ?? summary,
    activityState: activity?.state ?? (first ? "working" : undefined),
  };
}
