import { isDesktopRoute } from "@canopy/ui/desktop";

interface RouteTarget {
  send(channel: "canopy:open-route", path: string, keyboard?: boolean): void;
  on(event: "did-start-navigation", listener: (event: { isMainFrame: boolean; isSameDocument: boolean }) => void): void;
  on(event: "did-navigate" | "did-stop-loading", listener: () => void): void;
}

/** Keep the latest request until the application's route listener is ready. */
export class AppRoutes {
  #ready = new WeakSet<RouteTarget>();
  #navigating = new WeakSet<RouteTarget>();
  #pending = new WeakMap<RouteTarget, { path: string; keyboard: boolean | undefined }>();

  track(target: RouteTarget): void {
    // Electron starts navigation before we can hand OAuth off to the browser. Pause delivery
    // until we know whether the current document (and its route listener) was replaced.
    target.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument) this.#navigating.add(target);
    });
    target.on("did-navigate", () => {
      this.#ready.delete(target);
      this.#navigating.delete(target);
    });
    target.on("did-stop-loading", () => {
      if (this.#navigating.delete(target)) this.#deliver(target);
    });
  }

  open(target: RouteTarget, path: string, keyboard?: boolean): void {
    if (!isDesktopRoute(path)) return;
    this.#pending.set(target, { path, keyboard });
    this.#deliver(target);
  }

  ready(target: RouteTarget): void {
    this.#ready.add(target);
    this.#deliver(target);
  }

  #deliver(target: RouteTarget): void {
    const route = this.#pending.get(target);

    if (!route || !this.#ready.has(target) || this.#navigating.has(target)) return;
    this.#pending.delete(target);
    target.send("canopy:open-route", route.path, route.keyboard);
  }
}
