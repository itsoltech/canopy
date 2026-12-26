import { motionPreferences } from "#lib/shared/ui/motion-preferences.svelte.ts";
import type { PromptEffect } from "@canopy/client-state/playful";
import { promptGlow } from "./prompt-glow.ts";
import { playful } from "./mode.ts";

export function promptAnimation(active: () => boolean, editor: () => HTMLElement | undefined) {
  let effect = $state<PromptEffect>();
  const preview = $derived(playful.enabled && active());
  const enabled = $derived(preview && !motionPreferences.reduced);

  $effect(() => {
    const root = preview && editor();

    if (root)
      return promptGlow(root, !enabled, (kind) => {
        if (enabled && playful.effect(kind, motionPreferences.reduced)) effect = kind;
      });
  });

  $effect(() => {
    if (!enabled) effect = undefined;

    if (!effect) return;
    const timeout = setTimeout(() => (effect = undefined), 1800);

    return () => clearTimeout(timeout);
  });

  return {
    get current() {
      return enabled ? effect : undefined;
    },
  };
}
