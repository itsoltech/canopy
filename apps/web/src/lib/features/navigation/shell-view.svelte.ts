import type { Navigation } from "$app/navigation";
import type { ReadonlyURL } from "$app/state";
import { untrack } from "svelte";
import { NAV_RAIL_WIDTH } from "@canopy/domain";
import type { SettingsState } from "#lib/features/settings/settings-state.svelte.ts";
import { DrawerHold } from "./drawer-hold.ts";
import type { SidebarLayout } from "./sidebar-layout.svelte.ts";
import { viewMemory } from "./view-memory.svelte.ts";
import { viewOf, views, type ViewId } from "./views.ts";

/** What the shell knows about the page, read live. */
export interface ShellViewSource {
  readonly url: () => ReadonlyURL;
  readonly error: () => boolean;
  /** A module redirect is about to replace the page. */
  readonly redirecting: () => boolean;
  /** Setup and the first-run intro hide the rail and the sidebar. */
  readonly focused: () => boolean;
  /** The window is at least `lg` (64rem): the rail and sidebar are columns, not a drawer. */
  readonly wide: () => boolean;
  readonly settings: SettingsState;
  readonly sidebar: SidebarLayout;
}

/**
 * The shell's view: which rail item is current, whether it has a sidebar, and the geometry that follows (the rail's
 * `--rail-width`, the sidebar's state attributes and the width left for the workspace). It records each visited
 * view's page for the rail and forgets a page that failed to load.
 */
export class ShellView {
  readonly #source: ShellViewSource;
  /** A drawer rail item chose a view with a sidebar: the drawer stays open while it opens. */
  readonly #drawer = new DrawerHold();

  constructor(source: ShellViewSource) {
    this.#source = source;
    $effect(() => this.#track());

    // A view that gains or loses the sidebar eases the column like a toggle: it opens from 0 (motion.css
    // `@starting-style`) or stays while it closes (SidebarColumn's exit). Before the DOM update, so the column's
    // width changes with `data-sidebar-settling` already set: a style read in between would start it at 0s.
    let hadSidebar: boolean | undefined;

    $effect.pre(() => {
      const hasSidebar = this.hasSidebar;

      if (hadSidebar !== undefined && hasSidebar !== hadSidebar) untrack(() => source.sidebar.settle());
      hadSidebar = hasSidebar;
    });
  }

  /** The view of the current route, if it has one. */
  get routeView(): ViewId | undefined {
    return viewOf(this.#source.url().pathname);
  }

  /** The current view; routes without one keep the last view, or the first module on when that one is off. */
  get view(): ViewId {
    const route = this.routeView;

    if (route) return route;
    const { settings } = this.#source;
    const last = viewMemory.current;
    const module = views[last].module;

    return module && settings.loaded && !settings.moduleEnabled(module) ? (settings.enabledModules[0] ?? last) : last;
  }

  get hasSidebar(): boolean {
    return this.#withSidebar(this.view);
  }

  /** The rail and the sidebar stand as columns. */
  get #columns(): boolean {
    return !this.#source.focused() && this.#source.wide();
  }

  /** `--rail-width`: the rail's column, 0 in the drawer and on focused pages. */
  get railWidth(): number {
    return this.#columns ? NAV_RAIL_WIDTH : 0;
  }

  /** `data-sidebar`: whether a visible sidebar column clears the page header from the native window controls. */
  get sidebarShown(): boolean {
    return this.#columns && this.hasSidebar && !this.#source.sidebar.collapsed;
  }

  /** `data-sidebar-collapsed`: a view without a sidebar counts as collapsed, without changing the saved choice. */
  get sidebarCollapsed(): boolean {
    return this.#source.focused() || !this.hasSidebar || this.#source.sidebar.collapsed;
  }

  /** Width left to the workspace once the sidebar reaches its target. */
  get workspaceWidth(): number {
    const { sidebar } = this.#source;
    const beside = this.#columns ? NAV_RAIL_WIDTH + (this.hasSidebar ? sidebar.target : 0) : 0;

    return (sidebar.viewport ?? 0) - beside;
  }

  /** A rail item in the drawer was chosen: a view with a sidebar keeps the drawer open to show it. */
  holdDrawer(view: ViewId): void {
    if (this.#withSidebar(view)) this.#drawer.hold(view);
    else this.#drawer.release();
  }

  /** The drawer closed or the user acted in its sidebar: later navigations close it again. */
  releaseDrawer(): void {
    this.#drawer.release();
  }

  /** Whether a navigation keeps the drawer open (`DrawerHold`). */
  keepsDrawer(navigation: Pick<Navigation, "type" | "to" | "complete">): boolean {
    return this.#drawer.keeps(navigation);
  }

  #withSidebar(view: ViewId): boolean {
    const { settings } = this.#source;

    // Issues and pull requests list and open without the Threads module; only their thread actions need it.
    if (view === "projects" || view === "issues" || view === "pull-requests") return true;

    return (view === "threads" || view === "bots") && (!settings.loaded || settings.moduleEnabled(view));
  }

  #track(): void {
    const url = this.#source.url();
    const view = viewOf(url.pathname);

    if (!view) return;

    if (this.#source.error()) untrack(() => viewMemory.forget(view));
    else if (this.#source.settings.loaded && !this.#source.redirecting()) untrack(() => viewMemory.visit(url));
  }
}
