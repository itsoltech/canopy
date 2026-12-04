import type { ui } from "@canopy/contracts";

type Counts = NonNullable<ui.OwnerActivityDay["counts"]>;

export type Metric = keyof Pick<Counts, "turns" | "threads" | "agents" | "subagents" | "messages">;

export const metrics: ReadonlyArray<{ key: Metric; label: string }> = [
  { key: "turns", label: "Turns" },
  { key: "threads", label: "Threads" },
  { key: "agents", label: "Agent profiles" },
  { key: "subagents", label: "Subagents" },
  { key: "messages", label: "Messages" },
];

export const activityNumber = new Intl.NumberFormat("en-US");
export const activityDuration = new Intl.NumberFormat("en-US", { style: "unit", unit: "day", unitDisplay: "long" });

const date = (day: string) => new Date(day + "T00:00:00Z");
const fullDay = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });
const monthName = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
export const activityDate = (day: string) => fullDay.format(date(day));
export const activityMonth = (day: string) => monthName.format(date(day));

export function activityCalendar(days: ui.OwnerActivityDay[], metric: Metric) {
  const first = days[0];
  const offset = first ? (date(first.day).getUTCDay() + 6) % 7 : 0;
  const weeks = Math.ceil((offset + days.length) / 7);
  const peak = days.reduce((max, day) => Math.max(max, Number(day.counts?.[metric] ?? 0n)), 0);
  const months: { week: number; label: string }[] = [];
  let activeDays = 0;
  let longestStreak = 0;
  let streak = 0;

  const cells = days.map((day, index) => {
    const position = index + offset;
    const week = Math.floor(position / 7);
    const month = activityMonth(day.day);

    if (date(day.day).getUTCDate() === 1 || index === 0) {
      const previous = months.at(-1);

      if (previous && week - previous.week < 2) months.pop();
      months.push({ week, label: month });
    }

    const count = day.counts?.[metric] ?? 0n;
    const level = count > 0n ? Math.ceil(Math.sqrt(Number(count) / peak) * 4) : 0;

    if (day.counts && (day.counts.turns > 0n || day.counts.threads > 0n || day.counts.messages > 0n)) {
      activeDays++;
      streak++;
      longestStreak = Math.max(longestStreak, streak);
    } else streak = 0;

    return { day, count, level, week, weekday: position % 7 };
  });

  return { cells, months, weeks, activeDays, longestStreak };
}

export type ActivityCalendar = ReturnType<typeof activityCalendar>;

export function activityCalendarBands(calendar: ActivityCalendar, count: number) {
  const weeks = Math.ceil(calendar.weeks / count);

  return Array.from({ length: count }, (_, index) => {
    const firstWeek = index * weeks;
    const endWeek = firstWeek + weeks;
    const cells = calendar.cells.filter(({ week }) => week >= firstWeek && week < endWeek);
    const months = calendar.months.filter(({ week }) => week >= firstWeek && week < endWeek);
    const firstDay = cells[0]?.day.day;

    if (firstDay && (months[0]?.week ?? Infinity) >= firstWeek + 2)
      months.unshift({ week: firstWeek, label: activityMonth(firstDay) });

    return { firstWeek, weeks, cells, months };
  });
}

export type ActivityCalendarBand = ReturnType<typeof activityCalendarBands>[number];
