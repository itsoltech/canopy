import type { Provider } from "@canopy/contracts";
import { runHoverIntent } from "#lib/shared/ui/safe-polygon.ts";

type FooterPanelId = "updates" | "provider-usage" | "usage" | "workers" | `provider-usage:${Provider}`;

/**
 * The footer panels share space and open on hover only: a click on their icon opens the full page instead.
 * Only the active panel can be open.
 */
export function footerPopovers() {
  let active = $state<FooterPanelId>();

  function panel(id: FooterPanelId) {
    const isOpen = () => active === id;

    function close() {
      if (isOpen()) active = undefined;
    }

    return {
      isOpen,
      close,
      get superseded() {
        return active !== undefined && !isOpen();
      },
      setOpen(open: boolean) {
        if (open) active = id;
        else close();
      },
      enter(event: PointerEvent & { currentTarget: HTMLElement }) {
        if (event.pointerType !== "mouse" || !window.matchMedia("(min-width: 40rem)").matches) return;
        const trigger = event.currentTarget;
        runHoverIntent(event, trigger, () => {
          if (trigger.isConnected) active = id;
        });
      },
    };
  }

  return {
    usage: panel("usage"),
    workers: panel("workers"),
    updates: panel("updates"),
    providerUsage: panel("provider-usage"),
    providerPanel: (provider: Provider) => panel(`provider-usage:${provider}`),
  };
}

export type FooterPopover = ReturnType<typeof footerPopovers>["updates"];
