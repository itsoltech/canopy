import type { ui } from "@canopy/contracts";
import { humanizeEnum } from "@canopy/domain/humanize";
import type { Tone } from "#lib/shared/ui/tone.ts";
import { formatLocalDateTime } from "#lib/shared/format.ts";

export const pending = (status: string) => ["queued", "running", "checking", "waiting"].includes(status);

const statuses = new Map<string, [string, Tone]>([
  ["collecting", ["Collecting replies", "sky"]],
  ["synthesizing", ["Writing synthesis", "sky"]],
  ["queued", ["Queued", "neutral"]],
  ["stopped", ["Stopped", "neutral"]],
  ["cancelled", ["Cancelled", "neutral"]],
  ["running", ["Working", "sky"]],
  ["checking", ["Checking reply", "violet"]],
  ["waiting", ["Waiting for you", "amber"]],
  ["expired", ["Timed out", "amber"]],
  ["partial", ["Partially completed", "amber"]],
  ["completed", ["Completed", "emerald"]],
  ["failed", ["Failed", "rose"]],
]);

const modes = new Map([
  ["note", "Note"],
  ["opinions", "Independent opinions"],
  ["synthesis", "Opinions and synthesis"],
  ["consultation", "Shared task"],
]);

export const responseFormat = (mode: string) => modes.get(mode) ?? humanizeEnum(mode);

export function roomStatus(status: string): [string, Tone] {
  return statuses.get(status) ?? [humanizeEnum(status), "neutral"];
}

export function localTime(iso: string) {
  const date = new Date(iso);

  return Number.isNaN(date.valueOf()) ? "" : formatLocalDateTime(date);
}

export function replyTarget(entry: ui.BotRoomEntry, previous?: ui.BotRoomEntry) {
  // Bot output quotes its request automatically. An owner's explicit quote or a correction always keeps its link.
  const quoted = entry.quoteEntryId;
  const request = entry.discussionId;

  if (quoted && (quoted !== request || (!entry.authorBotId && entry.kind !== "workspace_report"))) return quoted;

  if (entry.id === request || previous?.discussionId === request) return "";

  return request;
}

export function unansweredQuestions(entries: readonly ui.BotRoomEntry[]) {
  const answered = new Set(
    entries.flatMap((entry) => (entry.kind === "note" && !entry.authorBotId ? [entry.quoteEntryId] : [])),
  );

  return entries.filter((entry) => entry.kind === "question_to_owner" && !answered.has(entry.id));
}

export function waitingQuestions(view: ui.BotRoomView) {
  const collecting = new Set(view.discussions.filter((d) => d.status === "collecting").map((d) => d.id));
  const questions = unansweredQuestions(view.entries);

  return questions.filter(
    (entry) =>
      collecting.has(entry.discussionId) &&
      view.assignments.some(
        (job) =>
          job.discussionId === entry.discussionId &&
          job.botId === entry.authorBotId &&
          job.role === "consult" &&
          job.status === "running",
      ),
  );
}
