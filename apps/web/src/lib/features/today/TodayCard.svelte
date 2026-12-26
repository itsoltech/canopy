<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { todaySections, type TodaySection } from "@canopy/client-state/discovery/today-sections";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { textTones } from "#lib/shared/ui/tone.ts";

  let {
    section,
    count,
    actions,
    children,
    class: className,
  }: {
    section: TodaySection;
    count?: number;
    actions?: Snippet;
    children: Snippet;
    class?: ClassValue;
  } = $props();

  const id = $props.id();
  const look = $derived(todaySections[section]);
</script>

<section
  aria-labelledby={id}
  class={[
    "grid min-w-0 grid-cols-1 rounded-xl bg-surface px-4 shadow-xs ring-1 ring-zinc-950/10 dark:shadow-none dark:ring-white/10",
    className,
  ]}
>
  <div class="flex min-h-12 flex-wrap items-center gap-x-2 py-2 pointer-coarse:py-0">
    <h2
      {id}
      class="flex grow basis-36 items-center gap-2 text-base font-semibold text-balance pointer-coarse:min-h-12 pointer-coarse:py-2"
    >
      <Icon
        name={look.icon}
        tone="inherit"
        class={section === "attention" && !count ? "text-icon-muted" : textTones[look.tone]}
      />
      <span>{look.title}</span>
      {#if count}
        <Badge tone={look.tone}>{count.toLocaleString()}</Badge>
      {/if}
    </h2>
    {@render actions?.()}
  </div>
  {@render children()}
</section>
