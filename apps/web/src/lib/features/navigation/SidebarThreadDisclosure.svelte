<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import { expandTrack, inOut } from "#lib/shared/ui/motion.ts";

  let {
    label,
    working = false,
    searching = false,
    expanded,
    ontoggle,
    children,
  }: {
    label: string;
    working?: boolean;
    searching?: boolean;
    expanded: boolean;
    ontoggle: () => void;
    children: Snippet;
  } = $props();

  const id = $props.id();
  let searchOpen = $state(true);
  const open = $derived(searching ? searchOpen : expanded);

  $effect(() => {
    if (!searching) searchOpen = true;
  });

  function toggle() {
    if (searching) searchOpen = !searchOpen;
    else ontoggle();
  }
</script>

<h2 class:working>
  <Button
    class="w-full"
    size="sm"
    variant="ghost"
    icon="chevron-right"
    aria-expanded={open}
    aria-controls={id}
    onclick={toggle}
  >
    {label}
    <span aria-hidden="true" class="ms-1 h-px flex-1 bg-current opacity-25"></span>
  </Button>
</h2>
<div {id}>
  {#if open}
    <div
      class="grid min-w-0 grid-rows-[1fr]"
      transition:expandTrack={{ easing: inOut }}
      onoutrostart={(event) => (event.currentTarget.inert = true)}
      onintrostart={(event) => (event.currentTarget.inert = false)}
    >
      <div class="min-h-0 min-w-0">
        <div class="pt-0.5">{@render children()}</div>
      </div>
    </div>
  {/if}
</div>

<style>
  .working :global(button) {
    color: color-mix(in oklab, light-dark(var(--theme-sky-700), var(--theme-sky-400)) 60%, var(--theme-muted));
    --icon-color: currentColor;
  }

  h2 :global(button > svg:first-child) {
    transition: rotate var(--duration-fast) var(--ease-in-out);
  }

  h2 :global(button[aria-expanded="true"] > svg:first-child) {
    rotate: 90deg;
  }

  :global(:where(html:not([data-motion="full"]))) {
    h2 :global(button > svg:first-child) {
      transition: none;
    }
  }
</style>
