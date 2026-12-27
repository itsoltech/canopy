<script lang="ts">
  import { promptTints, shortcutEffects } from "@canopy/client-state/playful";
  import type { PromptShortcut } from "@canopy/domain/playful-prompts";
  import { palette } from "@canopy/ui";
  import { positionNow } from "#lib/shared/ui/floating.ts";
  import { instructionCard } from "./prompt-preview.ts";

  let { text, shortcut }: { text: string; shortcut: PromptShortcut } = $props();
  const id = $props.id();
  let trigger = $state<HTMLSpanElement>();
  let open = $state(false);

  function toggle() {
    open = !open;
  }

  function keydown(event: KeyboardEvent) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();

    if (!event.repeat) toggle();
  }

  $effect(() => {
    const anchor = trigger;

    if (!open || !anchor || !shortcut.hint) return;
    const range = document.createRange();
    range.selectNodeContents(anchor);
    const tip = instructionCard({ range, effect: shortcutEffects[shortcut.kind], hint: shortcut.hint });
    tip.id = id;
    tip.classList.add("max-h-(--float-available-height)", "overflow-y-auto", "select-text");
    document.body.append(tip);
    tip.showPopover();
    positionNow(anchor, tip, { placement: "top", offset: 8 });

    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    const close = () => (open = false);

    const outside = (event: Event) => {
      const path = event.composedPath();

      if (!path.includes(anchor) && !path.includes(tip)) close();
    };

    document.addEventListener("pointerdown", outside, options);
    document.addEventListener("focusin", outside, options);
    document.addEventListener("scroll", outside, options);
    window.addEventListener("resize", close, options);
    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      },
      options,
    );

    return () => {
      listeners.abort();
      tip.remove();
    };
  });
</script>

<!-- An inline span can wrap mid-phrase and stays part of copied and quoted text. -->
{#if shortcut.hint}
  <span
    bind:this={trigger}
    role="button"
    tabindex="0"
    aria-label={`Show agent instruction for “${text.slice(shortcut.start, shortcut.end).replace(/\s+/g, " ")}”`}
    aria-expanded={open}
    aria-describedby={open ? id : undefined}
    class="cursor-pointer rounded-sm focus-ring select-text"
    onclick={() => document.getSelection()?.isCollapsed && toggle()}
    onkeydown={keydown}>{@render phrase()}</span
  >
{:else}
  {@render phrase()}
{/if}

{#snippet phrase()}
  {#each promptTints(shortcut, text) as { from, to, tint } (from)}<span
      class="underline decoration-dotted underline-offset-2"
      style:color={`light-dark(${palette[tint][700]}, ${palette[tint][300]})`}>{text.slice(from, to)}</span
    >{/each}
{/snippet}
