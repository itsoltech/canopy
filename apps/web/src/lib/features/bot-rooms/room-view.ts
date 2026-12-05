import type { ui } from "@canopy/contracts";
import { humanizeEnum } from "@canopy/domain/humanize";
import { formatLocalDateTime } from "#lib/shared/format.ts";

export const pending = (status: string) => ["queued", "running", "checking", "waiting"].includes(status);

const modes = new Map([
  ["note", "Note"],
  ["opinions", "Independent opinions"],
  ["synthesis", "Opinions and synthesis"],
  ["consultation", "Shared task"],
]);

export const responseFormat = (mode: string) => modes.get(mode) ?? humanizeEnum(mode);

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

/** One line that stands for a message where it is linked from. */
export function entryExcerpt(entry: ui.BotRoomEntry, author: (id: string) => string) {
  const name = entry.kind === "workspace_report" ? "Canopy" : author(entry.authorBotId);

  return name + " · " + (entry.text || "Shared material");
}

/** How the owner asked: only for requests whose format, lead or workspace is not the plain group message. */
export function requestCaption(discussion: ui.BotRoomDiscussion, author: (id: string) => string, workspace = "") {
  const led = discussion.mode === "synthesis" || discussion.mode === "consultation";

  return [
    led && responseFormat(discussion.mode),
    led && discussion.leadBotId && "Lead " + author(discussion.leadBotId),
    discussion.mode === "consultation" &&
      discussion.recipientBotIds.length > 0 &&
      "Consultants " + discussion.recipientBotIds.map(author).join(", "),
    discussion.workspaceId && "Workspace " + (workspace || "unavailable"),
  ]
    .filter(Boolean)
    .join(" · ");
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
