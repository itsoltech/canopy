import { timestampMs, type Timestamp } from "@bufbuild/protobuf/wkt";
import type { bots, ui } from "@canopy/contracts";
import { noticePreview } from "@canopy/domain";
import { hasComposerContent, isUnplacedComposerTarget } from "@canopy/domain/composer-drafts";
import { sharesThreads } from "@canopy/domain/computer-presence";
import { REMOTE_BOTS } from "@canopy/domain/computers";
import { goalLook, isFinishedGoal } from "@canopy/domain/goals";
import { activityOf, pendingTurnLabel, workState } from "@canopy/domain/thread-activity";
import { isThreadSnoozed } from "@canopy/domain/thread-snooze";

type Source = { kind: "thread"; thread: ui.Thread } | { kind: "bot"; bot: bots.Bot };

interface ActivitySources {
  threads: ReadonlyMap<string, ui.Thread> | undefined;
  bots: readonly bots.Bot[];
  computers: ReadonlyMap<string, ui.LinkedComputer>;
  staleBotHomes: ReadonlySet<string>;
  botExecuting?: (id: string) => boolean;
  now: number;
}

export interface TodayItem {
  key: string;
  label: string;
  at: number;
  source?: Source;
  preview?: string;
}

interface Summary {
  attention: TodayItem[];
  completed: TodayItem[];
  working: TodayItem[];
  unfinished: TodayItem[];
}

export function draftTimes(drafts: readonly ui.LocalComposerDraft[]) {
  const times = new Map<string, number>();

  for (const { draft, files, touchedAtMs, pendingForm } of drafts) {
    const target = draft?.target;

    if (!target || pendingForm || !hasComposerContent(draft?.content, files.length)) continue;

    if (target.threadId || isUnplacedComposerTarget(target)) times.set(target.threadId, Number(touchedAtMs));
  }

  return times;
}

const time = (stamp: Timestamp | undefined) => (stamp ? timestampMs(stamp) : 0);

function item(source: Source, at: number, label: string, preview = ""): TodayItem {
  const key = source.kind === "thread" ? `thread:${source.thread.id}` : `bot:${source.bot.id}`;

  return { key, label, at, source, preview };
}

function requestLabel(thread: ui.Thread) {
  if (thread.noticeInteractionKind === "permission") return "Approval";

  if (thread.noticeInteractionKind === "elicitation") return "Form";

  return thread.noticeInteractionKind === "question" ? "Question" : "Needs input";
}

function unfinishedLabel(thread: ui.Thread) {
  if (thread.status === "failed" || thread.lastTurnStatus === "failed") return "Turn failed";

  if (thread.status === "interrupted" || thread.lastTurnStatus === "interrupted") return "Interrupted";

  if (thread.goalStatus && !isFinishedGoal(thread.goalStatus)) return `Goal · ${goalLook(thread.goalStatus).label}`;

  if (thread.tasks && thread.tasks.completed < thread.tasks.total)
    return `Tasks done (${thread.tasks.completed} of ${thread.tasks.total})`;

  return "";
}

interface Day {
  start: number;
  end: number;
  drafts: ReadonlyMap<string, number>;
  setAside: ReadonlySet<string>;
}

function addThread(summary: Summary, thread: ui.Thread, day: Day) {
  const source: Source = { kind: "thread", thread };
  const state = workState(thread);
  const at = time(activityOf(thread));

  if (state === "needs") {
    const preview = thread.noticeInteractionId ? thread.noticePreview : "";
    summary.attention.push(item(source, at, requestLabel(thread), preview));

    return;
  }

  // An asynchronous question does not stop the running turn. Its preview can be an unrelated, older reply.
  if (thread.hasPendingRequests && thread.interactionRoute !== "parent") {
    summary.attention.push(item(source, at, "Optional question"));

    return;
  }

  if (state !== "idle") {
    const labels = {
      asks: "Asking agent",
      starting: pendingTurnLabel(thread.status),
      running: "Working",
      background: "Working in the background",
    };

    summary.working.push(item(source, at, labels[state], thread.tasks?.current));

    return;
  }

  // Use the reply time, not the creation time or a later queued message. Older gateways only report activity.
  if (thread.status === "idle" && (thread.lastTurnStatus || thread.unseenResult) === "completed") {
    const reply = time(thread.lastReplyAt ?? thread.lastActivityAt);

    if (reply >= day.start && reply < day.end) {
      const label = thread.scheduleId ? "Scheduled task" : "Agent reply";
      summary.completed.push(
        item(source, reply, label, thread.unseenResult === "completed" ? thread.noticePreview : ""),
      );
    }
  }

  // Completing or deferring a personal priority keeps it out of suggestions, independent of the agent's result.
  if (day.setAside.has(thread.id)) return;
  const draft = day.drafts.get(thread.id);
  const label = draft ? "Draft" : unfinishedLabel(thread);

  if (label) summary.unfinished.push(item(source, draft ?? at, label));
}

function addBot(summary: Summary, bot: bots.Bot, index: ActivitySources, day: Day) {
  const source: Source = { kind: "bot", bot };
  const card = bot.pendingApproval;

  // A thread projection is the same decision as the thread's own request.
  if (card?.status === "pending" && !card.threadId && (!card.expiresAt || time(card.expiresAt) > index.now)) {
    summary.attention.push(item(source, time(card.createdAt), card.kind === "question" ? "Question" : "Approval"));

    return;
  }

  if (index.botExecuting?.(bot.id) ?? bot.executing) {
    summary.working.push(item(source, time(bot.updatedAt), "Working"));

    return;
  }

  const message = bot.lastUnreadMessage ?? bot.lastMessage;

  if (!message || message.senderId !== bot.id || message.recipientId !== "user" || message.kind !== "message") return;
  const at = time(message.createdAt);

  if (message.failed) summary.unfinished.push(item(source, at, "Reply failed"));
  else if (at >= day.start && at < day.end)
    summary.completed.push(item(source, at, "Reply", noticePreview(message.text)));
}

/** One local calendar day, including 23- and 25-hour days. No transcript or request reads. */
export function summarizeToday(
  index: ActivitySources,
  drafts: ReadonlyMap<string, number>,
  setAside: ReadonlySet<string>,
): Summary {
  const { threads, computers, staleBotHomes } = index;
  const date = new Date(index.now);
  const start = date.setHours(0, 0, 0, 0);
  const end = date.setDate(date.getDate() + 1);
  const day = { start, end, drafts, setAside };
  const summary: Summary = { attention: [], working: [], completed: [], unfinished: [] };

  function connected(nodeId: string) {
    const computer = computers.get(nodeId);

    return computer && !computer.unavailableReason && sharesThreads(computer) ? computer : undefined;
  }

  if (threads) {
    const draft = drafts.get("");

    if (draft) summary.unfinished.push({ key: "thread:new", label: "Draft", at: draft });

    for (const thread of threads.values()) {
      if (
        thread.deletedAt ||
        thread.archivedAt ||
        thread.status === "archived" ||
        thread.worktree?.removedAt ||
        (thread.nodeId && !connected(thread.nodeId)) ||
        isThreadSnoozed(thread, (id) => threads.get(id))
      )
        continue;
      addThread(summary, thread, day);
    }
  }

  for (const bot of index.bots) {
    if (bot.archived) continue;

    if (bot.nodeId && (staleBotHomes.has(bot.nodeId) || !connected(bot.nodeId)?.capabilities.includes(REMOTE_BOTS)))
      continue;
    addBot(summary, bot, index, day);
  }

  for (const rows of [summary.attention, summary.working, summary.completed, summary.unfinished])
    rows.sort((a, b) => b.at - a.at || a.key.localeCompare(b.key));

  return summary;
}
