<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import SwapText from "#lib/shared/ui/SwapText.svelte";

  let {
    saving,
    saved,
    disabled,
    onclick,
    class: className,
  }: {
    saving: boolean;
    saved: boolean;
    disabled: boolean;
    onclick: () => void;
    class?: ClassValue;
  } = $props();

  const label = $derived(saving ? "Saving…" : saved ? "Saved" : "Save for next time");
</script>

<Button
  variant="primary"
  {onclick}
  disabled={disabled || saving || saved}
  aria-label={label}
  aria-busy={saving}
  class={className}
>
  <span class="relative inline-grid" data-state={saved ? "done" : saving ? "spinning" : "idle"}>
    <SwapText text={label} reserve={["Save for next time", "Saving…"]} align="center" />
    {#if saving || saved}
      <span class="indicator absolute inset-y-0 start-1 grid items-center" aria-hidden="true">
        <span class="arc col-start-1 row-start-1"><Spinner class={saved ? "motion-safe:animate-none" : ""} /></span>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          class="col-start-1 row-start-1 size-4 stroke-current"
          stroke-width="2.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path pathLength="1" d="M5 12l5 5L20 7" />
        </svg>
      </span>
    {/if}
  </span>
</Button>

<style>
  /* Fade the progress arc and draw the check in the same slot on commit. */
  .arc {
    display: flex;
  }
  path {
    stroke-dasharray: 1;
    stroke-dashoffset: 1;
  }
  [data-state="done"] .arc {
    opacity: 0;
  }
  [data-state="done"] path {
    stroke-dashoffset: 0;
  }
  @media (prefers-reduced-motion: no-preference) {
    :global(html[data-motion="full"]) .arc {
      transition: opacity var(--duration-quick) var(--ease-smooth-out);
    }
    :global(html[data-motion="full"]) path {
      transition: stroke-dashoffset var(--duration-medium) var(--ease-smooth-out) var(--duration-micro);
    }
  }
</style>
