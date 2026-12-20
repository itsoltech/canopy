import { firstLine } from "../first-line.ts";
import type { ChatMessageView } from "./model.ts";

const providers = ["Slack", "Telegram", "Discord"];
const authorId = / \(-?[A-Za-z0-9]+\)$/;

function findProvider(parts: string[], sent: boolean) {
  if (sent) return providers.includes(parts[0] ?? "") ? 0 : -1;

  // A display name can contain a separator or provider name. New labels put the ID after the name.
  const afterAuthor = parts.findIndex(
    (part, index) => providers.includes(part) && authorId.test(parts[index - 1] ?? ""),
  );

  return afterAuthor >= 0 ? afterAuthor : parts.findIndex((part) => providers.includes(part));
}

export function messengerHeader(direction: NonNullable<ChatMessageView["messengerDirection"]>, label?: string) {
  const sent = direction === "sent";
  const parts = label?.split(" · ") ?? [];
  const providerIndex = findProvider(parts, sent);
  const provider = parts[providerIndex];
  const title = sent ? `Sent to ${provider ?? "a channel"}` : `From ${provider ?? "a channel"}`;

  const actor = !sent && providerIndex > 0 ? parts.slice(0, providerIndex).join(" · ") : undefined;
  const author = actor?.replace(authorId, "");
  const destination = parts.slice(providerIndex + 1);

  if (provider && /^thread (?:thread:)?\d+(?:\.\d+)?$/.test(destination.at(-1) ?? "")) destination.pop();

  if (actor && authorId.test(actor) && /^DM [\w.:-]+$/.test(destination.at(-1) ?? ""))
    destination.splice(-1, 1, "Direct message");

  const context = [author, ...destination].filter(Boolean).join(" · ");

  return { provider, context, title, author };
}

export function messengerPreview(message: ChatMessageView) {
  const files = message.attachments?.length ?? 0;
  const links = message.links?.length ?? 0;

  if (message.text.trim()) return firstLine(message.text).text;

  if (files) return files === 1 ? "1 attachment" : `${files} attachments`;

  return links === 1 ? "1 link" : links ? `${links} links` : "";
}

/** One calendar label per group, even across a daylight saving change. */
export function publicationDateLabel(at: Date, now: number): string {
  const today = new Date(now);

  if (at.toDateString() === today.toDateString()) return "Today";
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);

  if (at.toDateString() === yesterday.toDateString()) return "Yesterday";

  return at.toLocaleDateString("en", {
    month: "short",
    day: "numeric",
    ...(at.getFullYear() === today.getFullYear() ? { weekday: "long" } : { year: "numeric" }),
  });
}

/** Keep the version together when a release title wraps in a narrow conversation. */
export function publicationVersion(preview: string): string | undefined {
  return /(?:^| )(v?\d+\.\d+\.\d+(?:[-+][\w.+-]+)?)$/.exec(preview)?.[1];
}
