import type { Attachment } from "svelte/attachments";
import { motionPreferences } from "#lib/shared/ui/motion-preferences.svelte.ts";
import { duration } from "#lib/shared/ui/motion.ts";
import { watchTopModal } from "#lib/shared/ui/window-modal.ts";

export type Controls = ReadonlyMap<string, HTMLElement>;

export interface GuideSurface {
  modal?: HTMLDialogElement | undefined;
  controls: Controls;
}

const marker = "[data-guide]";

function containsMarker(nodes: NodeList) {
  for (const node of nodes) {
    if (node instanceof Element && (node.matches(marker) || node.querySelector(marker))) return true;
  }

  return false;
}

/** Ignore ordinary typing, streaming output and the guide's own outline. */
function affectsControls(change: MutationRecord) {
  if (change.type === "childList") return containsMarker(change.addedNodes) || containsMarker(change.removedNodes);

  return (
    change.attributeName === "data-guide" ||
    (change.target instanceof Element && (change.target.matches(marker) || change.target.querySelector(marker)))
  );
}

function available(target: HTMLElement) {
  return (
    target.isConnected &&
    !target.matches(":disabled") &&
    !target.closest("[hidden], [inert], [aria-hidden=true], [aria-disabled=true]") &&
    target.checkVisibility({ visibilityProperty: true })
  );
}

/** Only while a guide is running. Look at controls, never their captions, contents or field values. */
export function watchControls(update: (surface: GuideSurface) => void) {
  let modal: HTMLDialogElement | undefined;

  function read() {
    const controls = new Map<string, HTMLElement>();

    for (const element of (modal ?? document).querySelectorAll<HTMLElement>(marker)) {
      const key = element.dataset["guide"];

      if (!key || controls.has(key) || !available(element)) continue;

      if ((element.closest("dialog") ?? undefined) === modal) controls.set(key, element);
    }

    update({ modal, controls });
  }

  const observer = new MutationObserver((changes) => {
    if (changes.some(affectsControls)) read();
  });

  const stop = watchTopModal((next) => {
    // Keep the guide mounted while its own menu asks for confirmation.
    if (next?.closest("[data-guide-options]")) return;
    observer.disconnect();
    modal = next;
    observer.observe(modal ?? document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-guide", "hidden", "inert", "disabled", "open", "aria-disabled", "aria-hidden"],
    });
    read();
  });

  window.addEventListener("resize", read);

  return () => {
    stop();
    observer.disconnect();
    window.removeEventListener("resize", read);
  };
}

/** A native modal makes everything outside it inert. Reserve space so the hint never covers its sticky actions. */
export function inDialog(dialog: HTMLDialogElement, panel: HTMLElement) {
  if (!panel.isConnected || !dialog.matches(":modal")) return;
  dialog.append(panel);
  panel.showPopover();

  function reserve() {
    dialog.style.setProperty("--guide-height", `${panel.offsetHeight}px`);
  }

  reserve();
  dialog.setAttribute("data-guide-dialog", "");
  const observer = new ResizeObserver(reserve);
  observer.observe(panel);

  return () => {
    observer.disconnect();
    dialog.removeAttribute("data-guide-dialog");
    dialog.style.removeProperty("--guide-height");

    if (panel.matches(":popover-open")) panel.hidePopover();
    panel.remove();
  };
}

// A virtual feed keeps its reading anchor across native scrolls. Its own jump releases the anchor
// and accounts for the sticky composer, including when the latest reply is taller than the viewport.
const timelines = new WeakMap<HTMLElement, () => void>();

export function guideTimeline(jump: () => void): Attachment<HTMLElement> {
  return (element) => {
    timelines.set(element, jump);

    return () => {
      timelines.delete(element);
    };
  };
}

export function reveal(target: HTMLElement) {
  if (!available(target)) return;
  const key = target.dataset["guide"];

  const timeline =
    (key === "draft-next" || key === "feed-latest") && target.closest<HTMLElement>("[data-guide-timeline]");

  const jump = timeline && timelines.get(timeline);

  if (jump) jump();
  else target.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });

  // Give feedback even when the control was already on screen. Never move keyboard focus.
  if (!motionPreferences.reduced)
    target.animate({ outlineOffset: ["2px", "5px", "2px"] }, { duration: duration("medium") });
}
