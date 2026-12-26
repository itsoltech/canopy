import { motionPreferences } from "#lib/shared/ui/motion-preferences.svelte.ts";
import { promptEffect, type PromptEffect } from "@canopy/client-state/playful";
import { promptGlow, promptText } from "./prompt-glow.ts";
import { playful } from "./mode.ts";

export function promptAnimation(active: () => boolean, editor: () => HTMLElement | undefined) {
  let effect = $state<PromptEffect>();
  const enabled = $derived(playful.enabled && active() && !motionPreferences.reduced);

  $effect(() => {
    const root = enabled && editor();

    if (root) return promptGlow(root);
  });

  $effect(() => {
    if (!enabled) effect = undefined;

    if (!effect) return;
    const timeout = setTimeout(() => (effect = undefined), 1800);

    return () => clearTimeout(timeout);
  });

  function input(event: Event) {
    if (!enabled || !(event instanceof InputEvent) || event.isComposing || !event.inputType.startsWith("insert"))
      return;
    const selection = document.getSelection();
    const node = selection?.focusNode;

    if (!selection || !(node instanceof Text) || !selection.isCollapsed || !promptText(node)) return;
    const at = selection.focusOffset;
    const kind = promptEffect(node.data.slice(Math.max(0, at - 48), at), node.data.slice(at, at + 2));

    if (kind && playful.effect(kind, motionPreferences.reduced)) effect = kind;
  }

  return {
    input,
    get current() {
      return enabled ? effect : undefined;
    },
  };
}
