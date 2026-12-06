import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useSafeAreaFrame } from "react-native-safe-area-context";
import { router, usePathname, type Href } from "expo-router";
import type { ModuleId } from "@canopy/domain";
import { useAppearance } from "./appearance";
import { useSession } from "./session";
import { useDevicePreferences } from "../features/settings/device-preferences";
import { useOverview } from "./overview";
import { threadCacheCurrent } from "@canopy/client-state/thread-warm-set";
import { mobileThreadTapped } from "../features/settings/client-diagnostics";

/**
 * From this window width (dp, Android's large-screen class) the thread list stays beside the open thread, as on
 * the desktop web: tablets, unfolded foldables, phones in landscape. Narrower windows keep the stack
 * (list → thread). The width is read live, so folding, rotating and resizing switch layouts without a restart.
 */
export const WIDE_LAYOUT = 600;

function useLayoutState() {
  const { width } = useSafeAreaFrame();
  const device = useDevicePreferences();
  const sidebarOpen = !device.view.sidebarCollapsed;
  const { threadCache } = useSession();
  const { warming } = useOverview();
  const pathname = usePathname();
  const wide = width >= WIDE_LAYOUT;
  const { selectedModule, selectModule } = useModuleSelection(pathname);

  // Overview events can update a single thread without invalidating every layout consumer.
  return useMemo(() => {
    function open(href: Href) {
      if (wide) router.replace(href);
      else router.push(href);
    }

    return {
      wide,
      windowWidth: width,
      selectedModule,
      selectModule,
      sidebarOpen: wide && sidebarOpen,
      toggleSidebar() {
        device.setView({ sidebarCollapsed: sidebarOpen });
      },
      open,
      openThread(id: string) {
        warming?.yieldToNavigation();
        const cached = threadCache?.peek(id);
        mobileThreadTapped(
          id,
          Boolean(cached?.thread),
          Boolean(warming?.enabled && threadCacheCurrent(cached, warming.head(id))),
        );
        open({ pathname: "/thread/[id]", params: { id } });
      },
    };
  }, [wide, width, selectedModule, selectModule, sidebarOpen, device, warming, threadCache]);
}

function useModuleSelection(pathname: string) {
  const { modules } = useAppearance();
  const order = modules.join(",");
  const screen = pathname.split("/")[1] ?? "";

  const route: ModuleId | undefined = ["bot", "bot-room", "bot-exchange"].includes(screen)
    ? "bots"
    : ["thread", "thread-starting", "new-thread", "pull-request"].includes(screen)
      ? "threads"
      : undefined;

  const initial = route && modules.includes(route) ? route : modules[0];
  const [selection, setSelection] = useState({ order, route, value: initial });

  // Follow an opened conversation. Returning to the list keeps its tab until the configured order changes.
  if (selection.order !== order || selection.route !== route) {
    const value = route || selection.order !== order ? initial : selection.value;
    setSelection({ order, route, value });
  }

  const selectModule = useCallback((value: ModuleId) => setSelection({ order, route, value }), [order, route]);

  return { selectedModule: selection.value, selectModule };
}

const Context = createContext<ReturnType<typeof useLayoutState> | null>(null);

export function LayoutProvider({ children }: { children: ReactNode }) {
  return <Context.Provider value={useLayoutState()}>{children}</Context.Provider>;
}

export function useLayout() {
  const value = useContext(Context);

  if (!value) throw new Error("Missing LayoutProvider");

  return value;
}
