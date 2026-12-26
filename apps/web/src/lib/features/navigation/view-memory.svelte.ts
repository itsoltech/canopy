import type { ReadonlyURL } from "$app/state";
import { viewOf, views, type ViewId } from "./views.ts";

/** Query parameters that act once (open a dialog, a wizard or a bot's allowed actions, finish a connection) and must not reopen on a later visit. */
const oneTimeParams = ["add", "connection", "create", "reviewSkill", "rule"];

/**
 * The last page of each view in this tab, so a rail item returns where the user left that view. Routes without a
 * view (Settings, plugins) keep the last view current. It lives as long as the renderer and is never saved.
 */
export class ViewMemory {
  /** The last visited view; routes without a view highlight it. */
  current = $state<ViewId>("threads");
  #last = $state<Partial<Record<ViewId, string>>>({});

  visit(url: ReadonlyURL): void {
    const view = viewOf(url.pathname);

    if (!view) return;
    const search = new URLSearchParams(url.search);

    for (const name of oneTimeParams) search.delete(name);

    if (url.pathname === views.automations.home) {
      search.delete("template");
      search.delete("new", "task");
    }

    if (view === "connectors") search.delete("fromTask");

    if (url.pathname === views.connectors.home) search.delete("messaging", "1");

    const query = search.toString();
    this.current = view;
    this.#last[view] = query ? `${url.pathname}?${query}` : url.pathname;
  }

  href(view: ViewId): string {
    return this.#last[view] ?? views[view].home;
  }

  /** A remembered page that failed to load is not offered again. */
  forget(view: ViewId): void {
    delete this.#last[view];
  }
}

export const viewMemory = new ViewMemory();
