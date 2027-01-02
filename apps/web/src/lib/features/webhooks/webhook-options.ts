import type { ui } from "@canopy/contracts";

export const events = [
  { value: "turn.completed", label: "Turn completed" },
  { value: "turn.failed", label: "Turn failed" },
  { value: "turn.interrupted", label: "Turn interrupted" },
  { value: "interaction.created", label: "New question or approval" },
  { value: "thread.archived", label: "Thread archived" },
];

export const authTypes = [
  { value: "hmac_sha256", label: "HMAC-SHA256" },
  { value: "bearer", label: "Bearer token" },
  { value: "none", label: "No authentication" },
];

export function eventLabel(value: string) {
  if (value === "webhook.test") return "Test";

  return events.find((item) => item.value === value)?.label ?? value;
}

export function deliveryStatus({ statusCode, error }: ui.WebhookDelivery) {
  if (!statusCode) return error === "Timed out" ? "Timed out" : "No response";

  return `HTTP ${statusCode}`;
}

export function successful({ statusCode }: ui.WebhookDelivery) {
  return statusCode >= 200 && statusCode < 300;
}

export function hasFilters(filters: ui.WebhookFilters | undefined) {
  return Boolean(
    filters &&
    (filters.onlyMainThreads ||
      filters.createdByMcp !== undefined ||
      filters.threadIds.length ||
      filters.projectIds.length ||
      filters.providers.length),
  );
}

export function toggle(values: string[], id: string) {
  return values.includes(id) ? values.filter((value) => value !== id) : [...values, id];
}
