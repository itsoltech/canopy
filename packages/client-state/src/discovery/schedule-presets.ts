export const frequencies = [
  { value: "hourly", label: "Every hour" },
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Every weekday" },
  { value: "weekly", label: "Every week" },
  { value: "custom", label: "Custom (cron)" },
] as const;

export type Frequency = (typeof frequencies)[number]["value"];

export interface Preset {
  frequency: Exclude<Frequency, "custom">;
  time: string;
  weekday: string;
}

/** Recognize only the five-field schedules these controls can represent exactly. */
export function readPreset(cron: string): Preset | undefined {
  const fields = cron.trim().split(/\s+/);
  const [minute = "", hour = "", day, month, weekday = ""] = fields;

  if (fields.length !== 5 || day !== "*" || month !== "*" || !/^[0-5]?\d$/.test(minute)) return;

  if (hour === "*" ? weekday !== "*" : !/^([01]?\d|2[0-3])$/.test(hour)) return;

  if (!/^(\*|1-5|[0-7])$/.test(weekday)) return;

  const frequency = hour === "*" ? "hourly" : weekday === "*" ? "daily" : weekday === "1-5" ? "weekdays" : "weekly";

  return {
    frequency,
    time: `${hour === "*" ? "09" : hour.padStart(2, "0")}:${minute.padStart(2, "0")}`,
    weekday: frequency === "weekly" ? String(Number(weekday) % 7) : "1",
  };
}

function expression({ frequency, time, weekday }: Preset): string {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return "";

  const [hour, minute] = time.split(":").map(Number);

  if (frequency === "hourly") return `${minute} * * * *`;

  const day = { daily: "*", weekdays: "1-5", weekly: weekday }[frequency];

  return `${minute} ${hour} * * ${day}`;
}

/** Preserve the original spelling (including Sunday as 7) until the selected schedule changes. */
export function presetCron(preset: Preset, original = ""): string {
  const cron = expression(preset);
  const previous = readPreset(original);

  return previous && expression(previous) === cron ? original : cron;
}
