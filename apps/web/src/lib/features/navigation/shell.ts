import { getContext, setContext } from "svelte";
import type { SidebarLayout } from "./sidebar-layout.svelte.ts";
import type { ViewId } from "./views.ts";

/** Lets pages open the mobile navigation and toggle the desktop sidebar from their own top bar. */
export interface Shell {
  openMenu(): void;
  readonly openActivity?: (() => void) | undefined;
  readonly openDecisions?: (() => void) | undefined;
  readonly sidebar?: SidebarLayout | undefined;
  /** The desktop column is collapsed or the narrow navigation drawer is closed. */
  readonly sidebarHidden?: boolean;
  /** Width available to the workspace once the sidebar reaches its target. */
  readonly workspaceWidth?: number;
  /** The view of the current route, or the last one on routes without a view (Settings, plugins). */
  readonly view?: ViewId | undefined;
  /** The current view has a sidebar; without one, the sidebar toggle hides and Mod+B does nothing from `lg`. */
  readonly hasSidebar?: boolean;
}

const KEY = Symbol("shell");
export const provideShell = (shell: Shell) => setContext(KEY, shell);
export const useShell = (): Shell => getContext<Shell | undefined>(KEY) ?? { openMenu: () => {} };
