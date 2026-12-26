import { isEntityId } from "@canopy/domain/computers";
import { rendererDestinations } from "@canopy/domain/design/renderer-destinations";

const moduleRoutes = new Set<string>([
  "/pull-requests",
  "/issues",
  "/automations",
  "/explore",
  "/today",
  ...rendererDestinations.map(({ href }) => href),
]);

const detailPrefix = /^\/(?:projects|pull-requests)\//;

/** Exact conversation routes accepted by the activity notch. */
export function isDesktopActivityRoute(value: string): boolean {
  return /^\/(?:threads|bots)\/[a-zA-Z0-9~-]{1,100}$/.exec(value)?.[0] === value;
}

/** Module, Settings and conversation paths accepted by the desktop navigation bridge. */
export function isDesktopRoute(value: unknown): value is string {
  if (typeof value !== "string") return false;

  if (moduleRoutes.has(value) || isDesktopActivityRoute(value)) return true;

  if (/^\/settings(?:\/[a-zA-Z0-9_-]+)*\/?$/.exec(value)?.[0] === value) return true;

  const prefix = detailPrefix.exec(value)?.[0];

  return prefix !== undefined && isEntityId(value.slice(prefix.length));
}
