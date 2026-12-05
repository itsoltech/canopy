import { ui } from "@canopy/contracts";
import type { MascotState } from "#lib/features/bots/behaviour.ts";
import { pending } from "./room-view.ts";

// A gateway without live activity leaves the field unset; a newer value this client does not know reads the same way.
const steps: Partial<Record<ui.BotRoomActivity, string>> = {
  [ui.BotRoomActivity.WAITING_FOR_WORKER]: "Waiting for a worker",
  [ui.BotRoomActivity.THINKING]: "Thinking…",
  [ui.BotRoomActivity.READING_ROOM]: "Reading the room…",
  [ui.BotRoomActivity.WRITING]: "Typing…",
  [ui.BotRoomActivity.WORKSPACE_THREAD]: "Waiting for a thread result",
  [ui.BotRoomActivity.WAITING_FOR_YOU]: "Waiting for you",
};

export interface JobStep {
  label: string;
  state: MascotState;
}

/** What one unfinished assignment shows beside its bot. `asked`: its question to the owner has no answer yet. */
export function jobStep(job: ui.BotRoomAssignment, asked: boolean): JobStep {
  if (job.status === "queued") return { label: "Queued", state: "idle" };

  if (job.status === "checking") return { label: "Checking the reply…", state: "working" };

  if (job.activity === ui.BotRoomActivity.WAITING_FOR_YOU || (job.activity === ui.BotRoomActivity.UNSPECIFIED && asked))
    return { label: "Waiting for you", state: "waiting" };

  return {
    label: steps[job.activity] ?? "Working…",
    state: job.activity === ui.BotRoomActivity.WRITING ? "typing" : "working",
  };
}

/** One request that is still being worked on: a line per bot at work, and the bots waiting for a turn. */
export interface LiveWork {
  discussion: ui.BotRoomDiscussion;
  active: ui.BotRoomAssignment[];
  queued: ui.BotRoomAssignment[];
}

export function liveWork(view: ui.BotRoomView): LiveWork[] {
  const room = view.room;

  if (!room || room.archived) return [];

  return view.discussions.flatMap((discussion) => {
    if (discussion.epoch !== room.epoch || discussion.status === "stopped") return [];
    const jobs = view.assignments.filter((job) => job.discussionId === discussion.id && pending(job.status));

    if (!jobs.length && discussion.status !== "collecting" && discussion.status !== "synthesizing") return [];

    return [
      {
        discussion,
        active: jobs.filter((job) => job.status !== "queued"),
        queued: jobs.filter((job) => job.status === "queued"),
      },
    ];
  });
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
