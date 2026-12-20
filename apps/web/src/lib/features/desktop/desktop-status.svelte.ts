import { getContext, onMount, setContext } from "svelte";
import type { DesktopStatus } from "@canopy/ui/desktop";

const key = Symbol("desktop-status");

/** Share the shell's bridge subscription with descendants, including every message with file links. */
export function useDesktopStatus() {
  const shared = getContext<ReturnType<typeof watchDesktopStatus> | undefined>(key);

  return shared ?? setContext(key, watchDesktopStatus());
}

function watchDesktopStatus() {
  let status = $state<DesktopStatus>();

  onMount(() => {
    const bridge = window.canopyDesktop;

    if (!bridge) return;

    const off = bridge.onStatus((value) => {
      status = value;
    });

    void bridge.status().then(
      (value) => (status ??= value),
      () => {},
    );

    return off;
  });

  return {
    get status() {
      return status;
    },
    get remoteAddress() {
      const saved = status?.configuration;

      return saved?.mode === "remote" ? saved.gatewayUrl : undefined;
    },
  };
}
