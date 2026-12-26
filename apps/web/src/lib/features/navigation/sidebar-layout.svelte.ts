import { maxSidebarWidth, NAV_RAIL_WIDTH, SIDEBAR_WIDTH, sidebarWidthFor } from "@canopy/domain";
import { MediaQuery } from "svelte/reactivity";
import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import type { ResizeChange } from "#lib/shared/ui/resize-handle.ts";
import { duration } from "#lib/shared/ui/motion.ts";
import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";

/** Id of the desktop sidebar column (the toggle's `aria-controls`). */
export const SIDEBAR_ID = "app-sidebar";
export const SIDEBAR_HOTKEY = "Mod+B";

/** How long after the last change the width and collapse are saved (a drag saves once, when let go). */
const SAVE_DELAY_MS = 400;

/** Sidebar geometry not yet saved to device preferences. */
interface LayoutChange {
  sidebarWidth?: number;
  sidebarCollapsed?: boolean;
}

/**
 * Width and collapse of the desktop sidebar. Both live in device preferences; while the user
 * changes them the change shows at once as a draft and is saved once things are still. `viewport` (the
 * window's width, browser only) keeps the width under 45% of what the navigation rail leaves; the server renders
 * the same cap in CSS (`cssWidth`), so the first paint already has the right width.
 */
export class SidebarLayout {
  /** The window's width (bound from the root layout). */
  viewport = $state<number | undefined>(undefined);
  /** A ResizeHandle drag is going on. */
  dragging = $state(false);
  /** The column is easing to a new width (toggle, reset, snap), motion.css `t-sidebar`. */
  settling = $state(false);
  #width = $state<number | undefined>(undefined);
  #collapsed = $state<boolean | undefined>(undefined);
  #desktopPointer = new MediaQuery("(min-width: 64rem) and (not (any-pointer: coarse))");
  #roomForLabels = new MediaQuery("(min-width: 80rem)");
  #capabilities = useGatewayCapabilities();
  #pending: LayoutChange = {};
  #saveTimer: ReturnType<typeof setTimeout> | undefined;
  #settleTimer: ReturnType<typeof setTimeout> | undefined;
  get collapsed(): boolean {
    return this.#collapsed ?? devicePreferences.view.sidebarCollapsed;
  }

  /** The saved (or drafted) width, before the window's cap; 0 = default. */
  get #saved(): number {
    return this.#width ?? devicePreferences.view.sidebarWidth;
  }

  get #compact(): boolean {
    return this.#desktopPointer.current && devicePreferences.values.interfaceDensity === "compact";
  }

  get defaultWidth(): number {
    return this.#compact ? 240 : SIDEBAR_WIDTH.default;
  }

  get railExpanded(): boolean {
    const choice = devicePreferences.values.navigationLabels;

    if (choice !== "auto") return choice === "labels";

    return (
      this.#capabilities?.offerOnboarding === true &&
      this.#roomForLabels.current &&
      devicePreferences.values.interfaceDensity === "standard"
    );
  }

  get railWidth(): number {
    if (!this.railExpanded) return this.#compact ? 40 : NAV_RAIL_WIDTH;

    // Scale the space for names with Interface size, including the sidebar's window cap.
    return Number(devicePreferences.values.interfaceSize) * (this.#compact ? 11 : 12);
  }

  /** The width the sidebar has when open, px. */
  get width(): number {
    const saved = this.#saved || this.defaultWidth;
    const room = this.#room;

    return room === undefined ? saved : sidebarWidthFor(saved, room);
  }

  /** The window's width beside the navigation rail. */
  get #room(): number | undefined {
    return this.viewport === undefined ? undefined : this.viewport - this.railWidth;
  }

  /** The width the column is easing to, px: 0 when collapsed. */
  get target(): number {
    return this.collapsed ? 0 : this.width;
  }

  get maxWidth(): number {
    const room = this.#room;

    return room === undefined ? SIDEBAR_WIDTH.max : maxSidebarWidth(room);
  }

  /** `--sidebar-width`: the width capped by the window in CSS too (right on the server's first paint). */
  get cssWidth(): string {
    const width = this.#saved || this.defaultWidth;

    const share = `(100vw - ${this.railWidth}px) * ${SIDEBAR_WIDTH.viewportShare}`;

    return `clamp(${SIDEBAR_WIDTH.min}px, ${width}px, max(${SIDEBAR_WIDTH.min}px, ${share}))`;
  }

  /** Live, while dragging: the column follows (a snap to collapsed and back eases). */
  resize(size: number, collapsed: boolean): void {
    if (collapsed !== this.collapsed) this.settle();
    this.#width = size;
    this.#collapsed = collapsed;
  }

  /** A finished drag, key or reset of the handle. */
  change({ size, collapsed, reason }: ResizeChange): void {
    if (reason === "reset" || collapsed !== this.collapsed) this.settle();
    this.#width = size;
    this.#collapsed = collapsed;
    this.#save(
      collapsed ? { sidebarCollapsed: true } : { sidebarWidth: reason === "reset" ? 0 : size, sidebarCollapsed: false },
    );
  }

  toggle(): void {
    this.setCollapsed(!this.collapsed);
  }

  /** Focus inside a collapsing sidebar moves to the toggle (the sidebar becomes inert). */
  setCollapsed(collapsed: boolean): void {
    if (collapsed === this.collapsed) return;

    if (collapsed && document.getElementById(SIDEBAR_ID)?.contains(document.activeElement)) {
      [...document.querySelectorAll<HTMLElement>("[data-sidebar-toggle]")]
        .find((toggle) => toggle.checkVisibility())
        ?.focus();
    }

    this.settle();
    this.#collapsed = collapsed;
    this.#save({ sidebarCollapsed: collapsed });
  }

  /** Saves what is pending now (leaving the page). */
  flush(): void {
    clearTimeout(this.#saveTimer);
    const change = this.#pending;
    this.#pending = {};

    if (Object.keys(change).length === 0) return;
    // The settings show the change at once, so the drafts can go.
    devicePreferences.setView(change);
    this.#width = undefined;
    this.#collapsed = undefined;
  }

  /** The column eases to its new width: a toggle, reset or snap, or a view that gains or loses the sidebar. */
  settle(): void {
    this.settling = true;
    clearTimeout(this.#settleTimer);
    this.#settleTimer = setTimeout(() => (this.settling = false), duration("slow") + 50);
  }

  #save(change: LayoutChange): void {
    this.#pending = { ...this.#pending, ...change };
    clearTimeout(this.#saveTimer);
    this.#saveTimer = setTimeout(() => this.flush(), SAVE_DELAY_MS);
  }
}
