<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { formatDateTime, formatRelative, isoDateTime } from "#lib/shared/format.ts";
  import LiveTime from "#lib/shared/ui/LiveTime.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import { changeLabel, changeTone } from "./change-labels.ts";

  let { entry, class: className }: { entry: ui.ThreadChange; class?: ClassValue } = $props();
  const at = $derived(entry.changedAt);
  const recent = $derived(at && Date.now() - Number(at.seconds) * 1000 < 86_400_000);
</script>

<a
  href="/threads/{encodeURIComponent(entry.threadId)}"
  data-sveltekit-preload-data="off"
  class={[
    "-mx-2 grid min-w-0 grid-cols-1 gap-1 rounded-lg px-2 py-3 focus-ring hover:bg-zinc-950/4 dark:hover:bg-white/5",
    className,
  ]}
>
  <div class="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 text-sm/5 text-muted sm:text-xs/5">
    <span class={["font-medium", changeTone(entry)]}>{changeLabel(entry)}</span>
    {#if entry.count > 1}<span>{entry.count.toLocaleString()} turns</span>{/if}
    {#if entry.archived}<span>Archived</span>{/if}
    {#if at}
      <time datetime={isoDateTime(at)} class="ms-auto shrink-0 tabular-nums" {@attach tooltip(formatDateTime(at))}>
        {#if recent}<LiveTime active format={(now) => formatRelative(at, now)} />{:else}{formatDateTime(at)}{/if}
      </time>
    {/if}
  </div>
  <h3 class="text-base font-medium wrap-anywhere text-ink sm:text-sm">{entry.threadTitle || "Untitled thread"}</h3>
  {#if entry.preview}
    <p class="text-base/6 text-pretty wrap-anywhere text-zinc-600 sm:text-sm/5 dark:text-zinc-300">{entry.preview}</p>
  {/if}
  {#if entry.goalError}
    <p class="text-base/6 text-pretty wrap-anywhere text-muted sm:text-sm/5">{entry.goalError}</p>
  {/if}
</a>
