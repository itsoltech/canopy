<script lang="ts">
  import { timestampFromMs } from "@bufbuild/protobuf/wkt";
  import { threadSourceIcons } from "@canopy/ui/thread-row";
  import type { ClassValue } from "svelte/elements";
  import { sourceType } from "#lib/features/decisions/decision.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { clock } from "#lib/shared/clock.svelte.ts";
  import { formatDateTime, formatDay, formatRelative, formatTime, isoDateTime } from "#lib/shared/format.ts";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import ProjectMark from "#lib/shared/ui/ProjectMark.svelte";
  import { textTones, type Tone } from "#lib/shared/ui/tone.ts";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import type { TodayItem } from "./summary.ts";

  let {
    item,
    tone,
    when,
    class: className,
  }: { item: TodayItem; tone: Tone; when?: "time" | "age"; class?: ClassValue } = $props();

  const overview = useOverview();
  const source = $derived(item.source);
  const project = $derived(source?.kind === "thread" ? overview.project(source.thread.projectId) : undefined);

  const place = $derived.by(() => {
    if (!source) return "";

    if (source.kind === "bot") return overview.machine(source.bot.nodeId) || "Bot";

    return [project?.name || sourceType(source), overview.machine(source.thread.nodeId)].filter(Boolean).join(" · ");
  });

  const at = $derived(timestampFromMs(item.at));
</script>

<a
  href={item.href}
  class={[
    "-mx-2 flex min-w-0 items-center gap-2 rounded-lg px-2 py-3 focus-ring hover:bg-zinc-950/5 dark:hover:bg-white/5 desktop:cursor-default",
    className,
  ]}
>
  <div class="grid min-w-0 flex-1 grid-cols-1 gap-1">
    <div class="flex min-w-0 items-baseline justify-between gap-2">
      <span
        class="line-clamp-2 min-w-0 text-base/5 font-medium wrap-anywhere sm:text-sm/5"
        {@attach tooltip(item.title, { when: (node) => node.scrollHeight > node.clientHeight })}>{item.title}</span
      >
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
    </div>
    {#if item.preview}
      <p class="line-clamp-2 text-sm/5 wrap-anywhere text-zinc-700 dark:text-zinc-300">{item.preview}</p>
    {/if}
    <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm/5 text-muted sm:text-xs/5">
      <span class={["font-medium", textTones[tone]]}>{item.label}</span>
      {#if source && place}
        <span class="flex max-w-full min-w-0 items-center gap-1.5">
          {#if project}
            <ProjectMark
              name={project.name}
              color={project.color}
              kind={project.kind}
              imageBase64={project.imageBase64}
            />
          {:else}
            <Icon name={threadSourceIcons[source.kind]} size="sm" />
          {/if}
          <TruncatedText text={place} />
        </span>
      {/if}
    </div>
  </div>
  <Icon name="chevron-right" size="sm" />
</a>
