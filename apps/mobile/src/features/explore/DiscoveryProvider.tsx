import { useNavigationContainerRef, type NavigationState } from "expo-router";
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { useAppearance } from "../../state/appearance";
import { DiscoveryContext, DiscoveryRoutes, dismissDiscoveryGuide, GuideEnabled } from "./actions";

function currentHandles(state: NavigationState["routes"][number]["state"], found: Set<string>) {
  for (const route of state?.routes ?? []) {
    const params = route.params;

    if (params && "discovery" in params && params.discovery) found.add(String(params.discovery));
    currentHandles(route.state, found);
  }
}

// Track handles already observed in a committed stack. An interrupted transition must not evict a new entry.
export function DiscoveryProvider({ children }: { children: ReactNode }) {
  const [routes] = useState(() => new DiscoveryRoutes());
  const navigation = useNavigationContainerRef();
  const { tipsEnabled } = useAppearance();

  // A guide can outlive its visible hint. Keep all pending inputs, including a draft awaiting confirmation.
  useLayoutEffect(() => {
    if (!tipsEnabled) dismissDiscoveryGuide();
  }, [tipsEnabled]);

  useEffect(() => {
    let previous = new Set<string>();

    const stop = navigation.addListener("state", () => {
      const next = new Set<string>();
      currentHandles(navigation.getRootState(), next);

      for (const key of previous) if (!next.has(key)) routes.release(key);
      previous = next;
    });

    return () => {
      stop();
      dismissDiscoveryGuide();
    };
  }, [navigation, routes]);

  return (
    <DiscoveryContext.Provider value={routes}>
      <GuideEnabled.Provider value={tipsEnabled}>{children}</GuideEnabled.Provider>
    </DiscoveryContext.Provider>
  );
}
