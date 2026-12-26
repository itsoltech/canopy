import { lineOnChange, type LineContext, type ThreadQuote } from "@canopy/client-state/playful";
import { playful } from "./mode.ts";

/** Display a single aside for this context. Streaming updates do not extend its lifetime. */
export function briefLine(context: () => LineContext, due?: () => number) {
  const kind = $derived(playful.enabled ? context() : undefined);
  const deadline = $derived(kind ? due?.() : undefined);
  let text = $state<string>();
  let previous: LineContext;

  $effect(() => {
    text = undefined;

    const line = lineOnChange(previous, kind);
    previous = kind;

    if (!line) return;
    const delay = Math.max(0, (deadline ?? 0) - Date.now());

    let timer = setTimeout(() => {
      if (document.hidden) return;
      text = playful.line(line);

      if (text) timer = setTimeout(() => (text = undefined), 8000);
    }, delay);

    return () => clearTimeout(timer);
  });

  return () => text;
}

// The existing composer notice slot is scoped to the current thread. Never replace a toast or an Undo action.
let notice = $state<ThreadQuote>();
let timer: ReturnType<typeof setTimeout>;

export function showAside(threadId: string, kind: ThreadQuote["kind"], text: string | undefined) {
  if (!text) return;
  clearTimeout(timer);
  notice = { threadId, kind, text };
  timer = setTimeout(() => (notice = undefined), 5000);
}

export function threadAside(threadId: string | undefined) {
  return playful.enabled && notice?.threadId === threadId ? notice : undefined;
}

/** The unified picker stays open for effort and permissions. Wait until the composer is visible again. */
export function modelPickerAside(current: () => { thread: string; key: string | undefined }) {
  let open = $state(false);
  let selection: { thread: string; initial: string; picked: string } | undefined;

  return {
    get open() {
      return open;
    },
    set open(next: boolean) {
      open = next;

      if (next || !selection) return;
      const { thread, initial, picked } = selection;
      selection = undefined;

      const active = current();

      if (thread === active.thread && initial !== picked && active.key === picked)
        showAside(thread, "model", playful.line("model"));
    },
    select(picked: string) {
      if (!open || !playful.enabled) return;
      const { thread, key } = current();
      const initial = selection?.initial ?? key;

      if (initial) selection = { thread, initial, picked };
    },
  };
}
