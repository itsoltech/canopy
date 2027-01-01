import type { PlanTiming } from "#lib/features/schedules/schedule-plan.ts";

export * from "@canopy/client-state/discovery/message-timing";

const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const validDay = (day: string | null) => (day && /^[0-6]$/.test(day) ? day : "1");

export function readTiming(params: Pick<URLSearchParams, "get">): PlanTiming {
  const at = params.get("at") ?? "";
  const time = clock.test(at) ? at : "09:00";
  const repeat = params.get("repeat");

  if (repeat === "weekly") return { frequency: "weekly", weekday: validDay(params.get("day")), time };

  return { frequency: repeat === "weekdays" ? "weekdays" : "daily", time };
}

export function addTiming(query: URLSearchParams, timing?: PlanTiming) {
  if (!timing) return;

  if (timing.frequency === "weekdays" || timing.frequency === "weekly") query.set("repeat", timing.frequency);

  if (timing.frequency === "weekly") query.set("day", validDay(timing.weekday));

  if (clock.test(timing.time) && timing.time !== "09:00") query.set("at", timing.time);
}
