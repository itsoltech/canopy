import { onMount, untrack } from "svelte";
import { newThreadComposerFocus } from "./new-thread-composer-focus.ts";

/** The composer as its entry focus needs it. */
interface FocusableComposer {
  focus: (atEnd?: boolean) => void;
}

/**
 * The new-thread composer takes the focus when the page opens (unless the sidebar link opened it: that link hands
 * focus over itself) and stays the sidebar's focus target while it takes input. Call during component initialisation.
 */
export function focusComposerOnEntry(
  composer: () => FocusableComposer | undefined,
  locked: () => boolean,
  appendMaterial: () => boolean,
): void {
  let focusOnEntry = false;
  let mounted = $state(false);

  onMount(() => {
    focusOnEntry = !newThreadComposerFocus.fromSidebar;
    mounted = true;
  });

  $effect(() => {
    const editor = composer();

    if (!mounted || !editor || locked()) return;

    if (focusOnEntry) {
      focusOnEntry = false;

      if (!newThreadComposerFocus.fromSidebar) untrack(() => editor.focus(appendMaterial()));
    }

    return untrack(() => newThreadComposerFocus.bind(editor.focus));
  });
}
