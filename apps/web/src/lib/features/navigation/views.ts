import type { ModuleId } from "@canopy/domain";
import type { IconName } from "#lib/shared/ui/icons.ts";

/** Numbered views in shortcut order. */
export const viewIds = [
  "threads",
  "bots",
  "connectors",
  "issues",
  "pull-requests",
  "projects",
  "skills",
  "automations",
  "autoresearch",
] as const;

export const railViewIds = ["today", ...viewIds, "explore"] as const;

export type ViewId = (typeof railViewIds)[number];

export interface ViewDefinition {
  readonly id: ViewId;
  readonly label: string;
  readonly icon: IconName;
  /** Where the view opens when it has no remembered page, or when its active rail item is chosen again. */
  readonly home: string;
  /** The account module that turns this view on and off; views without one are always on. */
  readonly module?: ModuleId;
  /** Command id for the view's keyboard shortcut, if assigned. */
  readonly binding: string;
}

const define = (id: ViewId, label: string, icon: IconName, home: string, module?: ModuleId): ViewDefinition => ({
  id,
  label,
  icon,
  home,
  binding: `view:${id}`,
  ...(module && { module }),
});

export const views: Readonly<Record<ViewId, ViewDefinition>> = {
  threads: define("threads", "Threads", "chat-bubble-left-right", "/threads/new", "threads"),
  bots: define("bots", "Bots", "face-smile", "/bots", "bots"),
  connectors: define("connectors", "Connectors", "plug", "/connectors"),
  issues: define("issues", "Issues", "circle-dot", "/issues"),
  "pull-requests": define("pull-requests", "Pull requests", "git-pull-request", "/pull-requests"),
  projects: define("projects", "Projects", "folder", "/projects"),
  skills: define("skills", "Skills", "sparkles", "/skills"),
  automations: define("automations", "Automations", "bolt", "/automations", "threads"),
  autoresearch: define("autoresearch", "Autoresearch", "flask", "/autoresearch", "threads"),
  today: define("today", "Today", "calendar-days", "/today", "threads"),
  explore: define("explore", "Explore Canopy", "light-bulb", "/explore"),
};

/** Hiding a link leaves the view reachable from commands, shortcuts and direct links. */
export const optionalRailViews = [
  { view: views.connectors, preference: "showConnectors" },
  { view: views.issues, preference: "showIssues" },
  { view: views["pull-requests"], preference: "showPullRequests" },
  { view: views.projects, preference: "showProjects" },
  { view: views.skills, preference: "showSkills" },
  { view: views.automations, preference: "showAutomations" },
  { view: views.autoresearch, preference: "showAutoresearch" },
] as const;

/** Development pages that preview a view's content. */
const devPages = new Map<string, ViewId>([
  ["/dev/tool-calls", "threads"],
  ["/dev/long-thread", "threads"],
  ["/dev/bots", "bots"],
]);

const isViewId = (value: string): value is ViewId => railViewIds.some((id) => id === value);

/** The view a route belongs to, matched on whole path segments; Settings, plugins and setup have none. */
export function viewOf(pathname: string): ViewId | undefined {
  const dev = devPages.get(pathname);

  if (dev) return dev;
  const [, root = ""] = pathname.split("/");

  return isViewId(root) ? root : undefined;
}
