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
