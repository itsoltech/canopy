<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { ui } from "@canopy/contracts";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";

  let {
    state,
    pending,
    class: className,
  }: { state: ui.ReleaseEvidenceState; pending: boolean; class?: ClassValue } = $props();

  const State = ui.ReleaseEvidenceState;
  const done = $derived(state === State.CURRENT && !pending);
</script>

<div class={["flex items-center gap-1", className]}>
  {#if done || pending}
    <span
      class="t-check-badge relative grid size-4 shrink-0 place-items-center"
      data-state={done ? "done" : "spinning"}
      aria-hidden="true"
    >
      {#if pending}<Spinner />{/if}
      <span class="t-check-disc absolute inset-0 text-emerald-700 dark:text-emerald-400"
        ><Icon name="check-circle" tone="inherit" size="md" /></span
      >
    </span>
    <span class={done ? "text-emerald-800 dark:text-emerald-300" : "text-zinc-500"}>{done ? "Ready" : "Saving…"}</span>
  {:else if state === State.UNAVAILABLE}
    <Badge tone="rose">Unavailable</Badge>
  {:else if state === State.STALE}
    <Badge tone="amber">Outdated</Badge>
  {:else}
    <Badge>Missing evidence</Badge>
  {/if}
</div>

<style>
  .t-check-disc {
    opacity: 0;
    scale: var(--scale-large);
    transition:
      opacity var(--duration-quick) var(--ease-smooth-out),
      scale var(--duration-fast) var(--ease-smooth-out);
  }
  .t-check-badge[data-state="done"] .t-check-disc {
    opacity: 1;
    scale: 1;
  }
  :global(html:not([data-motion="full"])) .t-check-disc {
    transition: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .t-check-disc {
      transition: none;
    }
    .t-check-badge :global(.animate-spin) {
      animation: none;
    }
  }
</style>
