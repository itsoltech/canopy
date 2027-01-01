import type { ui } from "@canopy/contracts";
import { requestedSource, requestedTiming, sources } from "@canopy/client-state/discovery/message-check";
import type { PlanTiming } from "#lib/features/schedules/schedule-plan.ts";
import type { TaskConnector } from "#lib/features/onboarding/task-access.ts";
import { addTiming } from "./message-timing.ts";
import { addRequestKey } from "./check-request.ts";

export * from "@canopy/client-state/discovery/message-check";

export { addTiming, readTiming } from "./message-timing.ts";

export { rememberCheckRequest } from "./check-request.ts";

export function checkHref(project?: string, source?: string, timing?: PlanTiming, request?: string) {
  const query = new URLSearchParams({ help: "messages" });

  if (project) query.set("project", project);

  if (source && sources(source).length) query.set("source", source);
  addTiming(query, timing);
  addRequestKey(query, request);

  return `/explore?${query}`;
}

/** Keep message text, including channel names, out of the URL and browser history. */
export function checkRequestHref(text: string, project?: string): string {
  return checkHref(project, requestedSource(text), requestedTiming(text), crypto.randomUUID());
}

export function checkAccessHref(
  type: TaskConnector,
  project: ui.Project,
  source: string,
  timing: PlanTiming,
  request?: string,
) {
  const query = new URLSearchParams({
    fromTask: type === "mail" ? "inbox" : "slack-summary",
  });

  if (sources(source).includes(type)) query.set("check", source);
  query.set("project", project.id);
  addTiming(query, timing);
  addRequestKey(query, request);

  return `/connectors?${query}`;
}
