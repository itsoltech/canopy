import { weekdays, type PlanTiming } from "./schedule-plan.ts";

// A channel called #daily or #monday describes where to look, never when.
export function checkWords(text: string) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replaceAll("ł", "l")
    .replace(/#[\p{L}\d_.-]+/gu, "#")
    .replace(/\s+/gu, " ")
    .trim();
}

const daily =
  /\b(?:daily|everyday|(?:every|each) (?:day|morning|evening|night)|codzienn\w*|rano|kazdego (?:dnia|ranka|wieczoru)|co (?:dzien|wieczor))\b/;

const workdays =
  /\b(?:weekdays?|workdays|(?:every|each) workday|monday(?: (?:to|through) |\s*[-–]\s*)friday|dni robocze|(?:kazdy|co) dzien roboczy|kazdego dnia roboczego|od poniedzialku do piatku)\b/;

const weekly = /\b(?:weekly|(?:every|each|once a) week|co tydzien|raz (?:w tygodniu|na tydzien)|(?:co)?tygodniow\w*)\b/;

const days = [
  /\b(?:sundays?|niedziel[aeiy])\b/,
  /\b(?:mondays?|poniedzial(?:ek|k[iu]))\b/,
  /\b(?:tuesdays?|wtor(?:ek|k[iu]))\b/,
  /\b(?:wednesdays?|srod[aeuy])\b/,
  /\b(?:thursdays?|czwart(?:ek|k[iu]))\b/,
  /\b(?:fridays?|piat(?:ek|k[iu]))\b/,
  /\b(?:saturdays?|sobot[aey])\b/,
];

// In “summarize Monday’s messages every Friday”, only Friday specifies the schedule.
function repeatedDay(words: string) {
  const repeated =
    /\b(?:(?:each|every|co|kazd(?:y|a|ego|ej)) [a-z]+|[a-z]+days|poniedzialki|wtorki|srody|czwartki|piatki|soboty|niedziele)\b/g;

  for (const [phrase] of words.matchAll(repeated)) {
    const index = days.findIndex((day) => day.test(phrase));

    if (index >= 0) return index;
  }

  return -1;
}

export function hasRecurrence(words: string) {
  return daily.test(words) || workdays.test(words) || weekly.test(words) || repeatedDay(words) >= 0;
}

// A bare number such as "last 24 hours" is not a clock reading.
function clockTime(text: string) {
  const times =
    /(?:^|\s)(?:(at|o(?: godz(?:inie|\.)?)?)\s+)?(\d{1,2})(?::(\d{2}))?(?:\s*([ap])\.?m\.?)?(?=$|\s|[!?,;]|[.:](?!\d))/giu;

  let time: string | undefined;

  for (const [, at, hour, minute, period] of text.matchAll(times)) {
    if (!at && !minute && !period) continue;
    let h = Number(hour);

    if (time || h > 23 || Number(minute) > 59 || (period && (h < 1 || h > 12))) return;

    if (period) h = (h % 12) + (period.toLowerCase() === "p" ? 12 : 0);
    time = String(h).padStart(2, "0") + ":" + (minute ?? "00");
  }

  return time;
}

export function requestedTiming(text: string): PlanTiming {
  const words = checkWords(text);
  const time = clockTime(words) ?? "09:00";

  if (workdays.test(words)) return { frequency: "weekdays", time };
  const repeat = repeatedDay(words);

  if (repeat >= 0) return { frequency: "weekly", time, weekday: String(repeat) };

  if (weekly.test(words)) {
    const day = days.findIndex((pattern) => pattern.test(words));

    return { frequency: "weekly", time, weekday: day < 0 ? "1" : String(day) };
  }

  return { frequency: "daily", time };
}

export function timingLabel({ frequency, time, weekday }: PlanTiming) {
  if (frequency === "weekly") return `Every ${weekdays[Number(weekday)]} at ${time}`;

  return `Every ${frequency === "weekdays" ? "weekday" : "day"} at ${time}`;
}
