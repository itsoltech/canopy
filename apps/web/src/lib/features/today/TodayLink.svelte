<script lang="ts">
  import { timestampFromMs } from "@bufbuild/protobuf/wkt";
  import type { ClassValue } from "svelte/elements";
  import { sourceType } from "#lib/features/decisions/decision.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { clock } from "#lib/shared/clock.svelte.ts";
  import { formatDateTime, formatDay, formatRelative, formatTime, isoDateTime } from "#lib/shared/format.ts";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import type { TodayItem } from "./summary.ts";

  let { item, when, class: className }: { item: TodayItem; when?: "time" | "age"; class?: ClassValue } = $props();

  const overview = useOverview();
  const source = $derived(item.source);

  const place = $derived.by(() => {
    if (!source) return "";

    if (source.kind === "bot") return overview.machine(source.bot.nodeId) || "Bot";
    const { thread } = source;

    return [overview.project(thread.projectId)?.name || sourceType(source), overview.machine(thread.nodeId)]
      .filter(Boolean)
      .join(" · ");
  });

  const at = $derived(timestampFromMs(item.at));
</script>

<a
  href={item.href}
  class={[
    "-mx-2 grid min-w-0 grid-cols-1 gap-0.5 rounded-lg px-2 py-2 focus-ring hover:bg-zinc-950/5 dark:hover:bg-white/5 desktop:cursor-default",
    className,
  ]}
>
  <span class="flex min-w-0 items-baseline justify-between gap-2">
    <TruncatedText text={item.title} class="text-base/5 font-medium sm:text-sm/5" />
    {#if when && item.at}
      <time
        datetime={isoDateTime(at)}
        title={formatDateTime(at)}
        class="shrink-0 text-sm/5 text-muted tabular-nums sm:text-xs/5"
      >
        {when === "time"
          ? formatTime(at)
          : clock.now - item.at < 86_400_000
            ? formatRelative(at, clock.now)
            : formatDay(at)}
      </time>
    {/if}
  </span>
  {#if item.preview}
    <span class="line-clamp-2 text-sm/5 wrap-anywhere text-zinc-700 dark:text-zinc-300">{item.preview}</span>
  {/if}
  <span class="flex min-w-0 items-baseline gap-2 text-sm/5 text-muted sm:text-xs/5">
    <span class="shrink-0">{item.label}</span>
    {#if place}<TruncatedText text={place} />{/if}
  </span>
</a>
