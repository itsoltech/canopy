<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { tooltip } from "./tooltip.ts";

  /** Keep the branch's distinguishing suffix visible while the prefix can ellipsize with available space. */
  let { value, hint = true, class: className }: { value: string; hint?: boolean; class?: ClassValue } = $props();
  const split = $derived(value.length > 28);
</script>

<span
  class={["flex max-w-full min-w-0 font-mono whitespace-nowrap", className]}
  aria-label={value}
  {@attach tooltip(hint ? value : undefined, {
    when: (node) => Array.from(node.children).some((part) => part.scrollWidth > part.clientWidth),
  })}
>
  {#if split}
    <span class="min-w-0 truncate">{value.slice(0, -9)}</span><span class="max-w-full shrink-0 truncate [direction:rtl]"
      ><bdi dir="ltr">{value.slice(-9)}</bdi></span
    >
  {:else}
    <span class="truncate">{value}</span>
  {/if}
</span>
