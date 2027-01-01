import { getContext, onMount, setContext } from "svelte";
import { SvelteSet } from "svelte/reactivity";
import { goto } from "$app/navigation";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import { AgentTool, ItemStatus, type ui } from "@canopy/contracts";
import { isPreviewReady } from "@canopy/domain/release/agent-tools";
import { previewWork } from "@canopy/domain/agent-tool-settings";
import { splitReplySuggestions } from "@canopy/domain/reply-suggestions";
import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
import { taskHref } from "#lib/features/explore/catalog.ts";
import { tryOwnMaterial } from "#lib/features/explore/example-input.ts";
import { browserControl } from "#lib/features/preview/browser-control.svelte.ts";
import { weekdays } from "#lib/features/schedules/schedules.ts";
import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
import type { ThreadWorkspace } from "#lib/features/workspace/thread-workspace.svelte.ts";
import type { ThreadPageActions } from "./thread-page-actions.svelte.ts";
import type { ThreadState } from "./thread-state.svelte.ts";
import { useThreadDirectory, type ThreadDirectory } from "./thread-directory.ts";
import { useConnectorAccounts } from "#lib/features/connectors/accounts.svelte.ts";
import { taskConnectorGranted } from "#lib/features/onboarding/task-access.ts";
import { completedRequest, followUpKind, repeatable, slackSummaryRequest } from "./follow-up.ts";
import { useRepeatSchedule } from "./repeat-schedule.svelte.ts";
import { repeatTopic } from "./repeat-topic.ts";

interface Timeline {
  view: ThreadState;
  actions: ThreadPageActions;
  worker: ui.Worker | undefined;
  workspace: ThreadWorkspace;
  previewOpen: boolean;
}

interface Composer {
  readonly readOnly: boolean;
  draft(message: string): void;
}

const key = Symbol("turn-follow-ups");
const prefix = "canopy:thread-follow-up:";
const dismissed = new SvelteSet<string>();

function hidden(id: string) {
  if (dismissed.has(id)) return true;

  try {
    return localStorage.getItem(id) === "1";
  } catch {
    return false;
  }
}

function dismiss(id: string) {
  dismissed.add(id);

  try {
    localStorage.setItem(id, "1");
  } catch {
    // Keep the dismissal for this tab even when the browser blocks storage.
  }
}

function usedTool(view: ThreadState, turnId: string, name: string) {
  return view.ownEntries.some(
    ({ turnId: id, item: { content } }) =>
      id === turnId &&
      ((content.case === "agentBusCall" && content.value.toolName === name) ||
        (content.case === "toolCall" && content.value.name === name)),
  );
}

function alreadyScheduled(view: ThreadState, turn: ui.Turn) {
  const prompt = turn.messageText.trim();

  // The owner can change the prompt (for example the channel) before scheduling this report.
  return view.upcomingSchedules.some(
    (task) =>
      task.prompt.trim() === prompt ||
      (task.kind === "recurring" &&
        task.createdAt &&
        turn.completedAt &&
        timestampMs(task.createdAt) >= timestampMs(turn.completedAt)),
  );
}

function canPreview(worker: ui.Worker, view: ThreadState, turnId: string) {
  const browser = worker.agentTools.find((tool) => tool.tool?.tool === AgentTool.BROWSER);

  return (
    browser?.enabled &&
    !browser.blockedReason &&
    isPreviewReady(browser.tool) &&
    view.ownEntries.some(
      ({ turnId: id, item }) =>
        id === turnId &&
        item.status === ItemStatus.COMPLETED &&
        item.content.case === "toolCall" &&
        !item.content.value.isError &&
        previewWork(item, AgentTool.BROWSER) === "visual",
    )
  );
}

function activeTurn(timeline: Timeline, directory: ThreadDirectory, turn: ui.Turn, answerId: string) {
  const { view, worker } = timeline;
  const thread = view.thread;

  if (
    !thread ||
    thread.id !== directory.currentId ||
    !worker?.online ||
    worker.id !== thread.workerId ||
    !directory.canReply?.(answerId) ||
    view.replySuggestions.sending ||
    thread.spawnedByAgent ||
    view.pending.length ||
    view.secrets.some((s) => s.status === "pending") ||
    view.steers.some((s) => s.turnId === turn.id && s.status === "delivered")
  )
    return;

  return { ...timeline, worker, thread };
}

function useObservedRepeats(source: () => Timeline) {
  const directory = useThreadDirectory();
  const gateway = useGatewayCapabilities();
  const overview = useOverview();

  return useRepeatSchedule((scope) => {
    const timeline = source();
    const { view, actions } = timeline;
    const turn = view.ownTurns.at(-1);
    const thread = view.thread;

    if (
      !thread ||
      thread.nodeId ||
      thread.scheduleId ||
      thread.import ||
      overview.project(thread.projectId)?.kind !== "project" ||
      !turn ||
      turn.status !== "completed" ||
      turn.scheduleId ||
      turn.goalId ||
      turn.error ||
      !repeatable(turn) ||
      view.secrets.length ||
      !actions.canSchedule ||
      !gateway?.methods?.includes("ListSchedules") ||
      !gateway.methods.includes("CreateSchedule") ||
      !gateway.methods.includes("PreviewSchedule")
    )
      return;
    const time = turn.queuedAt ?? turn.startedAt ?? turn.completedAt;
    const topic = repeatTopic(turn.messageText);

    if (!time || !topic || alreadyScheduled(view, turn) || usedTool(view, turn.id, "schedule_recurring")) return;
    const reply = directory.replySource?.(turn.id);

    if (!reply || !activeTurn(timeline, directory, turn, reply.itemId)) return;
    const { text, replies } = splitReplySuggestions(reply.text);

    if (!completedRequest(turn, text)) return;

    return {
      scope,
      projectId: thread.projectId,
      threadId: thread.id,
      turnId: turn.id,
      at: timestampMs(time),
      topic,
      hasReplies: Boolean(replies.length),
    };
  });
}

function useSlackAccess(source: () => Timeline) {
  const overview = useOverview();
  const gateway = useGatewayCapabilities();
  const settings = useSettings();

  const access = useConnectorAccounts(() => {
    if (!settings.tipsEnabled) return;
    const { view } = source();
    const latest = view.ownTurns.at(-1);

    return view.thread &&
      !view.thread.nodeId &&
      latest?.status === "completed" &&
      slackSummaryRequest(latest.messageText) &&
      gateway?.supportsMethod("ListConnectors")
      ? "all"
      : undefined;
  });

  function canReadSlack(projectId: string) {
    const target = overview.project(projectId);

    return (
      !access.loading &&
      !access.error &&
      target &&
      access.accounts.some((a) => a.connectorType === "slack" && taskConnectorGranted(a, target))
    );
  }

  return canReadSlack;
}

/** The current timeline and its mounted composer share the suggestion. No action runs on render. */
export function provideTurnFollowUps(source: () => Timeline) {
  const directory = useThreadDirectory();
  const gateway = useGatewayCapabilities();
  const overview = useOverview();

  const canReadSlack = useSlackAccess(source);
  const observation = useObservedRepeats(source);
  let composer = $state.raw<() => Composer | undefined>();
  let advisor = $state.raw<() => "ready" | (() => void) | undefined>();

  onMount(() => {
    const sync = (event: StorageEvent) => {
      if (event.key?.startsWith(prefix) && event.newValue === "1") dismissed.add(event.key);
    };

    window.addEventListener("storage", sync);

    return () => window.removeEventListener("storage", sync);
  });

  function offer(turn: ui.Turn, answerId: string, answer: string, reuse?: () => void) {
    const direct = followUpKind(turn, answer);
    const observed = observation(turn.id);

    const pattern =
      direct === "daily" || direct === "weekly" ? (observed?.frequency === direct ? observed : undefined) : observed;

    const kind = pattern?.frequency ?? direct;

    if (!kind || !gateway?.clientPreferencesScope) return;
    const scope = `${prefix}${gateway.clientPreferencesScope}:`;
    const example = kind === "example" ? tryOwnMaterial(turn.messageText.trim()) : undefined;
    const id = example ? `${scope}example:${example.id}` : scope + kind;

    if (hidden(id) || (direct && direct !== kind && hidden(scope + direct))) return;
    const active = activeTurn(source(), directory, turn, answerId);

    if (!active) return;
    const { view, worker, workspace, actions, previewOpen, thread } = active;

    const action = (label: string, open: () => void) => ({ kind, label, open, dismiss: () => dismiss(id) });
    const project = overview.project(thread.projectId)?.kind === "project";

    switch (kind) {
      case "example":
        if (example && gateway.confirms("/explore")) return action(example.label, () => void goto(example.href));

        return;
      case "invoices":
        if (gateway.confirms("/explore"))
          return action(
            "Check unpaid invoices",
            () => void goto(taskHref("invoices", project ? thread.projectId : undefined)),
          );

        return;
      case "daily":
      case "weekly": {
        if (
          (slackSummaryRequest(turn.messageText) && !canReadSlack(thread.projectId)) ||
          !actions.canSchedule ||
          !gateway.methods?.includes("CreateSchedule") ||
          !gateway.methods.includes("PreviewSchedule") ||
          alreadyScheduled(view, turn) ||
          usedTool(view, turn.id, "schedule_recurring")
        )
          return;

        const label =
          kind === "daily"
            ? "Repeat daily"
            : pattern
              ? `Repeat every ${weekdays[pattern.observedWeekday]}`
              : "Repeat weekly";

        return action(label, () => actions.prepareSchedule({ frequency: kind, prompt: turn.messageText, ...pattern }));
      }

      case "skill":
        if (reuse) return action("Reuse this format", reuse);

        return;
      case "preview":
        if (previewOpen || browserControl.paused(thread.id) || !canPreview(worker, view, turn.id)) return;

        return action("Preview changes", () =>
          workspace.openPreview({ id: turn.id, tool: AgentTool.BROWSER }, worker.id),
        );
      case "checks":
        if (project && !thread.nodeId && gateway.confirms("/automations"))
          return action("Investigate future failures", () => void goto("/automations?template=checks"));

        return;
    }

    const editor = composer?.();

    if (!editor || thread.agentRole || thread.sandboxProfile || !directory.composerSelection) return;

    if (kind === "memory") {
      if (
        !project ||
        editor.readOnly ||
        !gateway.methods?.includes("ListMemoryNotes") ||
        usedTool(view, turn.id, "memory_save")
      )
        return;

      return action("Draft memory note", () =>
        editor.draft(`Save this preference in project memory. ${turn.messageText.trim()}`),
      );
    }

    if (
      view.ownEntries.some((e) => e.turnId === turn.id && e.item.content.case === "advisorConsultation") ||
      usedTool(view, turn.id, "ask_advisor")
    )
      return;
    const choice = advisor?.();

    if (!choice) return;

    if (choice !== "ready") return action("Choose an advisor", choice);

    return action("Ask the advisor", () =>
      editor.draft(
        "Ask the advisor for a second opinion on the code from your last review. Compare the findings without changing files.",
      ),
    );
  }

  return setContext(key, {
    offer,
    connectComposer(read: () => Composer | undefined) {
      composer = read;

      return () => {
        if (composer === read) composer = undefined;
      };
    },
    connectAdvisor(read: () => "ready" | (() => void) | undefined) {
      advisor = read;

      return () => {
        if (advisor === read) advisor = undefined;
      };
    },
  });
}

export const useTurnFollowUps = () => getContext<ReturnType<typeof provideTurnFollowUps> | undefined>(key);
