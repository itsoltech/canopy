import { messengerHeader, messengerPreview, publicationVersion } from "./messenger.ts";
import type { ApprovalView, ChatEntry, ChatMessageView } from "./model.ts";

// Only shorten a dated release heading. A time in ordinary prose can be the subject of the post.
const releaseDate = / [—–] \d{1,2} \p{L}{3,16} \d{4}, \d{1,2}:\d{2} [A-Z]{2,5}$/u;

/** Only an explicit link can move a rule into a post. The two can arrive on separate history pages. */
export function withPublications(entries: ChatEntry[], firstUnreadId: string | undefined) {
  if (!entries.some((entry) => entry.kind === "message" && entry.message.messengerPost)) return entries;
  const approvals = new Map<string, ApprovalView>();
  const paired = new Set<ApprovalView>();

  for (const entry of entries) {
    if (entry.kind !== "approval") continue;
    const approval = entry.approval;

    if (
      approval.id &&
      approval.status === "approved" &&
      approval.allowedByRule?.id &&
      approval.allowedByRule.label &&
      !approval.threadId &&
      approval.id !== firstUnreadId
    )
      approvals.set(approval.id, approval);
  }

  const decorated = entries.map((entry): ChatEntry => {
    if (entry.kind !== "message") return entry;
    const { message } = entry;
    const post = message.messengerPost;

    if (!post?.destinationKey || message.messengerDirection !== "sent" || !message.at || message.delivery) return entry;
    const { provider } = messengerHeader("sent", message.messengerLabel);
    const line = messengerPreview(message);
    const heading = line.replace(releaseDate, "");
    const preview = heading !== line && publicationVersion(heading) ? heading : line;

    if (!provider || !preview) return entry;
    const match = approvals.get(post.approvalId);
    const approval = match?.askedBy === message.senderId && !paired.has(match) ? match : undefined;

    if (approval) paired.add(approval);

    return {
      ...entry,
      message: {
        ...message,
        publication: {
          provider,
          accountName: post.accountName,
          preview,
          rule: approval?.allowedByRule,
          first: true,
          last: true,
        },
      },
    };
  });

  return decorated.filter((entry) => entry.kind !== "approval" || !paired.has(entry.approval));
}

export function samePublicationGroup(previous: ChatMessageView, current: ChatMessageView) {
  return (
    previous.publication &&
    current.publication &&
    previous.publication.provider === current.publication.provider &&
    previous.publication.accountName === current.publication.accountName &&
    previous.messengerPost?.destinationKey === current.messengerPost?.destinationKey
  );
}
