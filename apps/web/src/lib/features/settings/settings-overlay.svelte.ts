import type { Component } from "svelte";
import { SvelteMap } from "svelte/reactivity";
import type { ModuleId } from "@canopy/domain";
import { moduleRedirect } from "#lib/features/navigation/sections.svelte.ts";
import { goto, preloadData } from "$app/navigation";
import { match } from "$app/paths";
import { page } from "$app/state";
import {
  isSettingsRoute,
  movedSettingsHref,
  overlayKey,
  pageModule,
  type SettingsData,
  type SettingsForm,
} from "./settings-route.ts";

/** Every settings page, loaded on demand: any route under `/settings` works in the overlay as it is. */
type SettingsPage = Component<{ data: SettingsData; form: SettingsForm }>;

const modules = import.meta.glob<{ default: SettingsPage }>("/src/routes/settings/**/+page.svelte");

/** How long a Back that closes the overlay may take before the navigation goes on without it. */
const BACK_TIMEOUT_MS = 1000;

/** Goes back one history entry and waits until the router has taken it in. */
function back(): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      removeEventListener("popstate", done);
      clearTimeout(timer);
      // The router's own popstate handling runs first; a macrotask later the page underneath is the current entry.
      setTimeout(resolve);
    };

    const timer = setTimeout(done, BACK_TIMEOUT_MS);
    addEventListener("popstate", done);
    history.back();
  });
}

export type OverlayPage =
  | { readonly status: "loading" }
  | {
      readonly status: "loaded";
      readonly component: SettingsPage;
      /** What the route's loads returned (layouts included), as SvelteKit passes it to the page. */
      readonly data: SettingsData;
      readonly params: Readonly<Record<string, string>>;
    }
  | { readonly status: "error"; readonly code: number; readonly message: string };

type Loaded = OverlayPage | { readonly redirect: string };

/**
 * Settings as an overlay over whatever page is open (SvelteKit shallow routing): opening one adds a
 * history entry with the settings URL and `page.shallow`, without navigating, so the page underneath
 * stays mounted as it was. The settings page's data comes from `preloadData`, its component from the
 * route's own `+page.svelte`. Moving between settings pages replaces that entry: Back (and Escape)
 * leave Settings in one step, whatever was visited inside.
 */
class SettingsOverlay {
  /** Settings pages loaded for the overlay, by `overlayKey`. */
  readonly pages = new SvelteMap<string, OverlayPage>();
  /**
   * A direct load handing over to the overlay: the page shown meanwhile (`handOver`); `ready` once the
   * page underneath is in place (before that the dialog shows the route's own content).
   */
  bridging = $state<{ readonly url: URL; readonly ready: boolean }>();
  /** The visible Settings view takes precedence over the still-mounted page's window title. */
  title = $state<string>();
  #token = 0;
  #handingOver = false;

  /** Opens `href` over the current page (`replace`: instead of the settings page already open). */
  async open(href: string, replace: boolean): Promise<void> {
    const token = ++this.#token;
    let url = new URL(href, page.url.origin);
    const moved = movedSettingsHref(url);

    // A former Settings page is a view of its own now: navigate there, never into the overlay.
    if (moved) return this.leave(moved);

    for (let hops = 0; ; hops++) {
      const key = overlayKey(url);
      const loaded = await this.#load(key);

      if (token !== this.#token) return;

      if (!("redirect" in loaded)) {
        this.pages.set(key, loaded);
        break;
      }

      // `/settings` goes on to its first section; a redirect out of Settings is a real navigation.
      const next = new URL(loaded.redirect, url);

      const view = movedSettingsHref(next);

      if (view) return this.leave(view);

      if (hops >= 3 || !isSettingsRoute((await match(next.href))?.id)) return goto(loaded.redirect);
      url = next;
    }

    const over = replace ? page.state.settingsOver : overlayKey(page.url);
    await goto(url, {
      shallow: true,
      replace,
      state: { settingsOver: over ?? overlayKey(page.url) },
      persistState: true,
    });
  }

  /**
   * Leaves Settings for a page outside it. An overlay entry shares the router's navigation index with the page
   * underneath, so a navigation that replaced it would leave Back with that page's URL but this page's content.
   * The overlay entry closes first (Back to the page underneath) and the page opens as a new entry after it.
   * Without an overlay entry (a settings page loaded on its own) the page replaces the settings one.
   */
  async leave(href: string): Promise<void> {
    if (isSettingsRoute(page.shallow?.route?.id)) {
      await back();

      return goto(href);
    }

    return goto(href, { replace: isSettingsRoute(page.route.id) });
  }

  /**
   * Replaces the current history entry with `href`, loaded as a new document. For an overlay entry Back or Forward
   * restores whose settings page left Settings (from an older version): a router navigation that replaced it would
   * keep the navigation index it shares with the page before it, so Back would keep this page's content, and closing
   * the overlay first would drop the entries after it. A document load opens the address as it is (query and fragment
   * included), Back loads the page before it again and Forward stays. Only this app's own addresses.
   */
  replaceEntry(href: string): void {
    const url = new URL(href, location.origin);

    if (url.origin === location.origin) location.replace(url.href);
  }

  /** Removes a one-shot query parameter that has no effect on the page's loaded data. */
  async consumeQuery(name: string): Promise<boolean> {
    const current = page.shallow;

    if (!current || !isSettingsRoute(current.route?.id) || !current.url.searchParams.has(name)) return false;
    const entry = this.pages.get(overlayKey(current.url));

    if (entry?.status !== "loaded") return false;
    const url = new URL(current.url.href);
    url.searchParams.delete(name);
    this.pages.set(overlayKey(url), entry);
    await goto(url, { shallow: true, replace: true, state: page.state, persistState: true });

    return page.shallow?.url.href === url.href;
  }

  /** Loads a page the overlay shows but has not loaded (Forward into Settings, a hand-over). */
  async ensure(key: string): Promise<void> {
    if (this.pages.has(key)) return;
    this.pages.set(key, { status: "loading" });
    await this.reload(key);
  }

  /** Loads the page again (after its data changed); the old one stays on screen meanwhile. */
  async reload(key: string): Promise<void> {
    const loaded = await this.#load(key);

    if ("redirect" in loaded) {
      this.pages.delete(key);

      if ((page.shallow ? overlayKey(page.shallow.url) : "") === key) await this.open(loaded.redirect, true);

      return;
    }

    this.pages.set(key, loaded);
  }

  /**
   * A settings page loaded on its own (a new tab, a reload) goes over the page it was opened from (kept
   * in `page.state` across reloads) or else the first enabled module: that page replaces the history entry and the
   * settings page is opened over it, so closing it goes there. The dialog stays on screen throughout.
   */
  async handOver(enabled: readonly ModuleId[]): Promise<void> {
    if (this.#handingOver) return;
    this.#handingOver = true;
    const url = new URL(page.url.href);
    const key = overlayKey(url);
    const routeId = page.route.id;
    const saved = page.state.settingsOver;

    try {
      const target = saved && !isSettingsRoute((await match(saved))?.id) ? saved : "/";
      const over = moduleRedirect(new URL(target, page.url.origin), enabled) ?? target;
      const load = routeId ? modules[pageModule(routeId)] : undefined;

      if (load)
        this.pages.set(key, {
          status: "loaded",
          component: (await load()).default,
          data: page.data,
          params: { ...page.params },
        });
      this.bridging = { url, ready: false };
      await goto(over, { replace: true, reset: false });
      this.bridging = { url, ready: true };
      await goto(url, { shallow: true, state: { settingsOver: over }, persistState: true });
    } finally {
      this.bridging = undefined;
      this.#handingOver = false;
    }
  }

  async #load(key: string): Promise<Loaded> {
    const route = await match(key);
    const result = await preloadData(key);

    if (result.type === "redirect") return { redirect: result.location };

    if (result.type === "error") return { status: "error", code: result.status, message: result.error.message };
    const load = route ? modules[pageModule(route.id)] : undefined;

    if (!route || !load) return { status: "error", code: 404, message: "Not found" };

    return { status: "loaded", component: (await load()).default, data: result.data, params: route.params };
  }
}

export const settingsOverlay = new SettingsOverlay();
