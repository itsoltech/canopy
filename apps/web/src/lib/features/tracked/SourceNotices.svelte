<script lang="ts">
  import { timestampMs } from "@bufbuild/protobuf/wkt";
  import { formatRelative } from "@canopy/domain/format";
  import type { ClassValue } from "svelte/elements";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import LiveTime from "#lib/shared/ui/LiveTime.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import type { NoticeTone, SourceNotice } from "./sources.ts";

  /**
   * Why a tracked list may be incomplete: computers and sources it could not read in full, those that need the owner
   * first. The first two always show; the rest fold behind one row below them, so more notices arriving while the
   * list loads only change that row's count.
   */
  let {
    notices,
    items,
    class: className,
  }: {
    notices: readonly SourceNotice[];
    /** What the list holds, in the plural (`pull requests`). */
    items: string;
    class?: ClassValue;
  } = $props();

  const SHOWN = 2;
  const shown = $derived(notices.slice(0, SHOWN));
  const folded = $derived(notices.slice(SHOWN));

  const tones: Record<NoticeTone, string> = {
    info: "text-sky-600 dark:text-sky-400",
    warning: "text-amber-600 dark:text-amber-400",
    error: "text-rose-600 dark:text-rose-400",
  };
</script>

{#snippet notice(entry: SourceNotice)}
  <li class="flex min-w-0 gap-2 py-1">
    <span class={["flex h-5 shrink-0 items-center", tones[entry.tone]]}
      ><Icon
        name={entry.tone === "info" ? "information-circle" : "exclamation-triangle"}
        size="sm"
        tone="inherit"
      /></span
    >
    <div class="min-w-0 flex-1 text-sm/5 sm:text-xs/5">
      <p class="font-medium text-zinc-800 dark:text-zinc-200">{entry.title}</p>
      {#if entry.detail}<p class="text-zinc-500 dark:text-zinc-400">{entry.detail}</p>{/if}
      {#if entry.retryAt}
        {@const retryAt = entry.retryAt}
        <p class="text-zinc-500 dark:text-zinc-400">
          <LiveTime
            active
            format={(now) =>
              timestampMs(retryAt) > now ? `Try again ${formatRelative(retryAt, now)}.` : "Refresh to try again."}
          />
        </p>
      {/if}
      {#if entry.action}<TextLink href={entry.action.href}>{entry.action.label}</TextLink>{/if}
    </div>
  </li>
{/snippet}

{#if notices.length}
  <div class={["min-w-0", className]}>
    <ul role="list" aria-label={`Some ${items} may be missing`}>
      {#each shown as entry (entry.key)}{@render notice(entry)}{/each}
    </ul>
    {#if folded.length}
      <Disclosure summaryClass="py-1 text-sm/5 text-zinc-600 sm:text-xs/5 dark:text-zinc-300">
        {#snippet summary()}{folded.length} more {folded.length === 1 ? "notice" : "notices"}{/snippet}
        <ul role="list">
          {#each folded as entry (entry.key)}{@render notice(entry)}{/each}
        </ul>
      </Disclosure>
    {/if}
  </div>
{/if}
