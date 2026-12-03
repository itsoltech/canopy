import { runHoverIntent } from "#lib/shared/ui/safe-polygon.ts";

/**
 * The footer panels share space and open on hover only: a click on their icon opens the full page instead.
 * Only the active panel can be open.
 */
export function footerPopovers() {
  let active = $state<"updates" | "provider-usage" | "usage" | "workers">();

  function panel(id: NonNullable<typeof active>) {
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
        runHoverIntent(event, event.currentTarget, () => (active = id));
      },
    };
  }

  return {
    usage: panel("usage"),
    workers: panel("workers"),
    updates: panel("updates"),
    providerUsage: panel("provider-usage"),
  };
}

export type FooterPopover = ReturnType<typeof footerPopovers>["updates"];
