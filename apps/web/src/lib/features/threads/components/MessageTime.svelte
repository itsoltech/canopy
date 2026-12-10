<script lang="ts">
  import type { Timestamp } from "@bufbuild/protobuf/wkt";
  import type { ClassValue } from "svelte/elements";
  import { formatDateTime, formatTime, isoDateTime } from "#lib/shared/format.ts";

  let {
    at,
    completed = false,
    compactOnHover = false,
    class: className,
  }: { at: Timestamp; completed?: boolean; compactOnHover?: boolean; class?: ClassValue } = $props();

  const dateTime = $derived(formatDateTime(at));
</script>

<time
  class={["text-sm/5 text-zinc-500 tabular-nums sm:text-xs/5 dark:text-zinc-400", className]}
  datetime={isoDateTime(at)}
  title={compactOnHover ? dateTime : undefined}
  data-quote-skip
>
  {#if compactOnHover}
    <span class="[@media(hover:none)]:hidden">{formatTime(at)}</span>
    <span class="hidden [@media(hover:none)]:inline">{dateTime}</span>
  {:else}
    {completed ? "Completed " : ""}{dateTime}
  {/if}
</time>
