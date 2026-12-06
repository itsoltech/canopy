/** Bound the title in local watch input and its visible notice, including titles from older threads. */
export function botThreadNoticeTitle(title: string): string {
  const limit = 200;

  return title.length <= limit ? title : `${title.slice(0, limit - 1).replace(/\p{Surrogate}$/u, "")}…`;
}

export function botThreadPermissionPrompt(title: string, threadId: string, requestId: string): string {
  return `Thread "${title}" (thread_id: ${threadId}) is waiting for permission (request_id: ${requestId}).\nUse read_thread to inspect the requested action. Check whether the requested action fits the task you delegated. Use answer_interaction to allow or deny this request once. If you need the owner’s decision, leave the request open and ask them to review it.`;
}

/** Short event text, separate from the model's completion report and its transcript. */
export function threadNotice(title: string, status: string, computer = "", failure = ""): string {
  const subject = `“${title || "Thread"}”${computer ? ` on ${computer}` : ""}`;

  switch (status) {
    case "completed":
      return `${subject} finished`;
    case "failed":
      return failure ? `${failure} (${subject})` : `${subject} failed`;
    case "interrupted":
      return `${subject} was interrupted`;
    case "cancelled":
      return `${subject} was cancelled`;
    default:
      return `${subject} ended`;
  }
}

import { isEntityId } from "@canopy/domain/computers";
import { noticePreview } from "@canopy/domain/notice-preview";

const reportEnding =
  /(?: ended: |: the last confirmed turn ended as )(completed|failed|interrupted|cancelled)\.(?: A background follow-up could not be confirmed\.)?$/u;

const emptyReport =
  /^The turn (?:ended\.|completed without a final message\.|was (?:interrupted|cancelled) before it produced a final message\.)$/u;

/** Unwrap a delivered report from its saved platform input. Other bot input is never previewed here. */
export function threadReplyExcerpt(input: string, senderId: string): string {
  if (!isEntityId(senderId)) return "";
  const lineEnd = input.indexOf("\n");

  if (lineEnd < 0) return "";
  const heading = input.slice(0, lineEnd);
  const ending = reportEnding.exec(heading);

  if (!ending) return "";
  const source = heading.slice(0, ending.index);
  const local = source.startsWith("Thread ") && source.endsWith(` (${senderId})`);
  const linked = source.startsWith(`[canopy] thread ${senderId} on `);

  if (!local && !linked) return "";
  let reply = input.slice(lineEnd + 1).trim();

  if (ending[1] === "failed") {
    const body = reply.indexOf("\n\n");

    if (body < 0) return "";
    reply = reply.slice(body + 2).trimStart();
  }

  return emptyReport.test(reply) ? "" : noticePreview(reply, 240).toWellFormed();
}
