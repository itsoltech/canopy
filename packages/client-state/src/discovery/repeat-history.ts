import * as Schema from "effect/Schema";

const limit = 64;
const retentionDays = 28;
const digest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/u));
const record = Schema.Struct({ task: digest, thread: digest, day: Schema.Int });
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(record).check(Schema.isMaxLength(limit))));

export interface RepeatObservation {
  scope: string;
  projectId: string;
  threadId: string;
  topic: string;
  at: number;
}

export interface RepeatPattern {
  frequency: "daily" | "weekly";
  observedWeekday: number;
}

/** Calendar days in device time, so that a daylight saving change still gives two adjacent Mondays. */
export function localDay(at: number) {
  const date = new Date(at);

  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

export function entries(raw: string | null, today: number) {
  if (!raw || raw.length > 16_384) return [];

  try {
    return decode(raw).filter(({ day }) => day <= today && day > today - retentionDays);
  } catch {
    return [];
  }
}

function pattern(
  rows: readonly (typeof record.Type)[],
  current: typeof record.Type,
  today: number,
): RepeatPattern | undefined {
  const days = rows.filter((entry) => entry.task === current.task).slice(0, 3);
  const [last, middle, first] = days;

  if (
    !last ||
    !middle ||
    !first ||
    last.thread !== current.thread ||
    last.day !== current.day ||
    new Set(days.map((row) => row.thread)).size !== 3
  )
    return;
  const interval = last.day - middle.day;

  if ((interval !== 1 && interval !== 7) || middle.day - first.day !== interval || today - last.day >= interval) return;

  return {
    frequency: interval === 7 ? "weekly" : "daily",
    observedWeekday: new Date(last.day * 86_400_000).getUTCDay(),
  };
}

export function repeatDate(observation: RepeatObservation) {
  const { scope, projectId, threadId, topic, at } = observation;
  const now = Date.now();
  const day = localDay(at);
  const today = localDay(now);

  if (
    !scope ||
    !projectId ||
    !threadId ||
    !topic ||
    !Number.isSafeInteger(day) ||
    at > now ||
    day <= today - retentionDays
  )
    return;

  return { day, today };
}

/** One occurrence per topic and day. Reopening a thread or replaying a watch cannot add extra runs. */
export function addOccurrence(raw: string | null, current: typeof record.Type, today: number) {
  const rows = entries(raw, today);

  if (!rows.some((entry) => entry.task === current.task && entry.day === current.day)) rows.push(current);
  rows.sort((a, b) => b.day - a.day);
  const kept = rows.slice(0, limit);

  return { next: JSON.stringify(kept), pattern: pattern(kept, current, today) };
}
