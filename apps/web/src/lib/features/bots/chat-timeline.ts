import { clockOptions } from "#lib/shared/format.ts";

export {
  privateQuestionReply,
  replacesChatTail,
  repeatsTime,
  exchangePhrases,
  layoutChat,
  type ChatLayoutInput,
  type ChatRow,
  type ExchangePhrase,
  type ExchangeSegment,
} from "@canopy/domain/bot-chat";

const time = () => new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit", ...clockOptions() });
const weekday = new Intl.DateTimeFormat("en", { weekday: "long" });
const monthDay = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });
const fullDate = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" });
const full = () => new Intl.DateTimeFormat("en", { dateStyle: "full", timeStyle: "short", ...clockOptions() });

// Compare calendar dates, including days that are 23 or 25 hours long.
const calendarDay = (at: Date) => Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) / 86_400_000;

export function dateLineLabel(at: Date, now: number): string {
  const today = new Date(now);
  const days = calendarDay(today) - calendarDay(at);

  if (days <= 0) return "Today";

  if (days === 1) return "Yesterday";

  if (days < 7) return weekday.format(at);

  return (at.getFullYear() === today.getFullYear() ? monthDay : fullDate).format(at);
}

/** "8:44 PM". */
export const timeLabel = (at: Date): string => time().format(at);

const estimates = new Map<string, number>([
  ["date", 48],
  ["message", 84],
  ["question", 200],
  ["approval", 150],
]);

export const estimateChatRow = (kind: string) => estimates.get(kind) ?? 52;

/** Full date and time for tooltips. */
export const fullDateLabel = (at: Date): string => full().format(at);

const shortWeekday = new Intl.DateTimeFormat("en", { weekday: "short" });

/** Time of the last message in a list: "8:44 PM" today, "Yesterday", "Mon", then "Oct 3". */
export function listTimeLabel(at: Date, now: number): string {
  const label = dateLineLabel(at, now);

  if (label === "Today") return time().format(at);

  if (label === "Yesterday") return "Yesterday";
  const days = calendarDay(new Date(now)) - calendarDay(at);

  return days < 7
    ? shortWeekday.format(at)
    : (at.getFullYear() === new Date(now).getFullYear() ? monthDay : fullDate).format(at);
}
