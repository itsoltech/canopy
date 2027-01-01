<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";

  /** One disclosure contract for agents, queue and questions. Keep drafts mounted and
   * remove folded controls from focus/navigation. The outline belongs outside this clip.
   * By default the list overlays the thread. Inline panels reserve space in the footer
   * and provide their own scroll region so actions can stay outside it. */
  let {
    id,
    open,
    inline = false,
    scrollClass = "max-h-[20dvh] border-t border-zinc-950/5 dark:border-white/10",
    children,
    class: className,
  }: {
    id: string;
    open: boolean;
    inline?: boolean;
    scrollClass?: ClassValue;
    children: Snippet;
    class?: ClassValue;
  } = $props();
</script>

<div
  {id}
  class={["t-acc-panel t-composer-disclosure", inline && "grid-cols-1 overflow-clip *:overflow-visible", className]}
  data-open={open || undefined}
  inert={!open}
  data-feed-overlay={!inline || undefined}
>
  <div>
    {#if inline}
      {@render children()}
    {:else}
      <div class={["scroll-stable overflow-y-auto overscroll-contain", scrollClass]}>
        {@render children()}
      </div>
    {/if}
  </div>
</div>
