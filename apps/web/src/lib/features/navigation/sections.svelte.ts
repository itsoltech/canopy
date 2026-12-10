import type { ReadonlyURL } from "$app/state";
import type { ModuleId } from "@canopy/domain";
import { viewOf, views } from "./views.ts";

export const sectionLabels: Record<ModuleId, string> = { threads: "Threads", bots: "Bots" };

export const sectionHome = (id: ModuleId): string => (id === "threads" ? "/threads/new" : "/bots");

/** The module of a route's view; Settings, the app entry point and views without a module have none. */
export function sectionOf(pathname: string): ModuleId | undefined {
  const view = viewOf(pathname);

  return view ? views[view].module : undefined;
}

export function moduleRedirect(url: ReadonlyURL, enabled: readonly ModuleId[]): string | undefined {
  const home = sectionHome(enabled[0] ?? "threads");

  if (url.pathname === "/") {
    // Bookmarked project/workspace links from the original new-thread composer.
    if (enabled.includes("threads") && (url.searchParams.has("project") || url.searchParams.has("workspace")))
      return `${sectionHome("threads")}${url.search}${url.hash}`;

    return home;
  }

  const section = sectionOf(url.pathname);

  return section && !enabled.includes(section) ? home : undefined;
}
