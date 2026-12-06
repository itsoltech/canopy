import { ui } from "@canopy/contracts";
import { waitingForThreadResult, type BotActivityStep } from "./bot-chat-activity.ts";
import { pending } from "./room-view.ts";

// A gateway without live activity leaves the field unset; a newer value this client does not know reads the same way.
const steps: Partial<Record<ui.BotRoomActivity, string>> = {
  [ui.BotRoomActivity.WAITING_FOR_WORKER]: "Waiting for a worker",
  [ui.BotRoomActivity.THINKING]: "Thinking…",
  [ui.BotRoomActivity.READING_ROOM]: "Reading messages…",
  [ui.BotRoomActivity.WRITING]: "Typing…",
};

/** What one unfinished assignment shows beside its bot. `asked`: its question to the owner has no answer yet. */
export function jobStep(job: ui.BotRoomAssignment, asked: boolean): BotActivityStep {
  if (job.status === "queued") return { label: "Queued", state: "idle", active: false };

  if (job.status === "checking") return { label: "Checking the reply…", state: "working", active: true };

  if (job.activity === ui.BotRoomActivity.WAITING_FOR_YOU || (job.activity === ui.BotRoomActivity.UNSPECIFIED && asked))
    return { label: "Waiting for you", state: "waiting", active: false };

  if (job.activity === ui.BotRoomActivity.WORKSPACE_THREAD) return waitingForThreadResult;

  return {
    label: steps[job.activity] ?? "Working…",
    state: job.activity === ui.BotRoomActivity.WRITING ? "typing" : "working",
    active: job.activity !== ui.BotRoomActivity.WAITING_FOR_WORKER,
  };
}

/** One request that is still being worked on: a line per bot at work, and the bots waiting for a turn. */
export interface LiveWork {
  discussion: ui.BotRoomDiscussion;
  active: ui.BotRoomAssignment[];
  queued: ui.BotRoomAssignment[];
  /** Show a separate waiting line if the bot's own activity doesn't already show it. */
  workspaceThreadBotId: string;
}

export function hasRoomActivity(view: ui.BotRoomView) {
  return (
    view.assignments.some((job) => job.status === "running" || job.status === "queued") ||
    view.discussions.some((discussion) => !!discussion.activeWorkspaceBotId)
  );
}

export function liveWork(view: ui.BotRoomView): LiveWork[] {
  const room = view.room;

  if (!room || room.archived) return [];

  return view.discussions.flatMap((discussion) => {
    if (discussion.epoch !== room.epoch || discussion.status === "stopped") return [];
    const jobs = view.assignments.filter((job) => job.discussionId === discussion.id && pending(job.status));

    if (
      !jobs.length &&
      !discussion.activeWorkspaceBotId &&
      discussion.status !== "collecting" &&
      discussion.status !== "synthesizing"
    )
      return [];

    const workspaceShownByJob = jobs.some(
      (job) =>
        job.botId === discussion.activeWorkspaceBotId &&
        job.status === "running" &&
        job.activity === ui.BotRoomActivity.WORKSPACE_THREAD,
    );

    return [
      {
        discussion,
        active: jobs.filter((job) => job.status !== "queued"),
        queued: jobs.filter((job) => job.status === "queued"),
        workspaceThreadBotId: workspaceShownByJob ? "" : discussion.activeWorkspaceBotId,
      },
    ];
  });
}

/** Apply a light snapshot, or request a full read when newer conversation data is needed. */
export function applyRoomActivity(
  view: ui.BotRoomView,
  live: ui.GetBotRoomActivityResponse,
): ui.BotRoomView | undefined {
  const { running, workspaceThreadBots } = live;

  if (
    live.epoch !== view.room?.epoch ||
    live.lastSequence !== (view.entries.at(-1)?.sequence ?? 0n) ||
    view.assignments.some((job) => (job.status === "running") !== Object.hasOwn(running, job.id)) ||
    Object.keys(workspaceThreadBots).some((id) => !view.discussions.some((discussion) => discussion.id === id))
  )
    return;

  let changed = false;

  const assignments = view.assignments.map((job) => {
    if (job.status !== "running" || running[job.id] === job.activity) return job;

    changed = true;

    return { ...job, activity: running[job.id] ?? ui.BotRoomActivity.UNSPECIFIED };
  });

  const discussions = view.discussions.map((discussion) => {
    const activeWorkspaceBotId = workspaceThreadBots[discussion.id] ?? "";

    if (activeWorkspaceBotId === discussion.activeWorkspaceBotId) return discussion;

    changed = true;

    return { ...discussion, activeWorkspaceBotId };
  });

  return changed ? { ...view, assignments, discussions } : view;
}

/** Bots that ended without a reply for the same reason; a failure stands alone. */
export interface MissedReply {
  key: string;
  failed: boolean;
  synthesis: boolean;
  botIds: string[];
  detail: string;
}

function missedReplies(jobs: readonly ui.BotRoomAssignment[]) {
  const missed = new Map<string, MissedReply>();

  jobs.forEach((job, index) => {
    if (job.entryId || !["failed", "cancelled", "expired"].includes(job.status)) return;
    const synthesis = job.role === "synthesis";

    // A later attempt, also one that is still running, replaces this outcome.
    if (jobs.slice(index + 1).some((next) => next.role === job.role && (synthesis || next.botId === job.botId))) return;
    const failed = job.status === "failed";
    const key = failed ? job.id : `${job.role}:${job.detail}`;
    const group = missed.get(key);

    if (group) group.botIds.push(job.botId);
    else missed.set(key, { key, failed, synthesis, botIds: [job.botId], detail: job.detail });
  });

  return [...missed.values()];
}

/** What stays under a request once work on it ended: missing replies and a synthesis the owner can start. */
export function settledWork(room: ui.BotRoom, discussion: ui.BotRoomDiscussion, jobs: readonly ui.BotRoomAssignment[]) {
  const working =
    discussion.status === "collecting" ||
    discussion.status === "synthesizing" ||
    jobs.some((job) => pending(job.status));

  const offer =
    !working &&
    !room.archived &&
    room.epoch === discussion.epoch &&
    discussion.status !== "stopped" &&
    discussion.mode !== "opinions";

  const retry =
    offer &&
    discussion.status === "partial" &&
    jobs.some((job) => job.role === "synthesis" && !pending(job.status) && job.status !== "completed");

  const refresh = offer && discussion.newerMaterial;

  return { missed: missedReplies(jobs), retry, refresh };
}
