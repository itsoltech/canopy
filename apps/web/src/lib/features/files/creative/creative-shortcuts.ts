import { matchesHotkey } from "#lib/shared/ui/hotkeys.ts";
import type { CreativeSession } from "./creative-session.svelte.ts";
import type Player from "./Player.svelte";
import type Timeline from "./Timeline.svelte";

const editing = 'input, textarea, select, [contenteditable], [role="textbox"], [popover], [role="menu"]';

// Scope the shortcuts to the focused studio, including when a tab and a side panel
// show different cuts. A later render or Follow agent update must never take focus.
export function focusStudio(studio: HTMLElement) {
  const active = document.activeElement;

  if (active?.closest(editing) || active?.closest("dialog") !== studio.closest("dialog")) return;

  const opener = active?.closest("[data-open-creative]");

  const pointerChoice = active?.matches(
    ":is([data-workspace-tab][aria-selected=true], [data-workspace-panel-header] [aria-pressed=true], .creative-view-switch [aria-pressed=true]):not(:focus-visible)",
  );

  if (active === document.body || opener || pointerChoice) studio.focus({ preventScroll: true });
}

function mark(session: CreativeSession, start: boolean) {
  const preview = session.render?.preview;

  if (!preview) return;
  const { frame, selection } = session;
  const from = selection?.from ?? preview.from;
  const to = selection?.to ?? preview.to;

  session.selection = start
    ? { from: frame, to: frame < to ? to : preview.to }
    : { from: frame >= from ? from : preview.from, to: frame + 1 };
}

const transportKeys = ["Space", "J", "K", "L", "Shift+L", "M", "F"] as const;

export type TransportKey = (typeof transportKeys)[number];

const shortcuts = [...transportKeys, "I", "O", "Shift+I", "Shift+O", "X"] as const;

export function creativeShortcut(
  event: KeyboardEvent,
  session: CreativeSession,
  player: Player | undefined,
  timeline: Timeline | undefined,
) {
  if (
    !player ||
    !timeline ||
    event.defaultPrevented ||
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  )
    return;

  if (!(event.target instanceof Element) || event.target.closest(editing)) return;

  if (
    event.currentTarget instanceof Element &&
    event.target.closest("dialog") !== event.currentTarget.closest("dialog")
  )
    return;

  // Buttons reached by Tab keep their native activation. Pointer clicks return
  // focus to the studio, so Space always controls playback after a mouse edit.
  if (event.key === " " && event.target.closest("button")) return;
  const key = shortcuts.find((shortcut) => matchesHotkey(event, shortcut));

  if (!key) return timeline.navigate(event);
  event.preventDefault();
  event.stopPropagation();

  if (event.repeat) return;
  timeline.release();
  const selection = session.selection;

  switch (key) {
    case "I":
    case "O":
      mark(session, key === "I");
      break;
    case "Shift+I":
    case "Shift+O":
      if (selection) player.seek(key === "Shift+I" ? selection.from : selection.to - 1);
      break;
    case "X":
      session.selection = undefined;
      break;
    default:
      player.transport(key);
  }
}
