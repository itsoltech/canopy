<script lang="ts">
  import { formatLocalDateTime, formatSpan } from "#lib/shared/format.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import { decisionKind, groups, sourceName, sourcePath, sourceType, type Decision } from "./decision.ts";
  import type { DecisionQueue } from "./queue.svelte.ts";

  let {
    queue,
    current,
    onselect,
    onclose,
  }: {
    queue: DecisionQueue;
    current: string | undefined;
    onselect: (decision: Decision) => void;
    onclose: () => void;
  } = $props();

  const sections = $derived(
    groups.map((group) => ({
      ...group,
      items: queue.decisions.filter((row) => row.group === group.id),
    })),
  );
</script>

{#each sections as section (section.id)}
  {#if section.items.length}
    <section class="mb-2">
      <h3 class="px-3 py-1.5 text-sm/5 font-semibold sm:text-xs/5">
        {section.label}
        <span class="ml-1 font-normal text-zinc-500 tabular-nums dark:text-zinc-400">{section.items.length}</span>
      </h3>
      {#each section.items as item (item.key)}
        <button
          type="button"
          aria-current={current === item.key ? "true" : undefined}
          class={[
            "grid w-full min-w-0 grid-cols-1 gap-0.5 rounded-lg px-3 py-2.5 text-left focus-ring sm:py-1.5",
            current === item.key ? "bg-zinc-950/8 dark:bg-white/10" : "hover:bg-zinc-950/5 dark:hover:bg-white/5",
          ]}
          onclick={() => onselect(item)}
        >
          <span
            class="flex items-baseline justify-between gap-2 text-sm/5 text-zinc-600 sm:text-xs/5 dark:text-zinc-400"
          >
            <span>{sourceType(item)} · {decisionKind(item)}</span>
            {#if item.createdAt}
              <span class="shrink-0 tabular-nums" title={formatLocalDateTime(new Date(item.createdAt))}>
                <span class="sr-only">Waiting </span>{formatSpan(queue.now - item.createdAt)}
              </span>
            {/if}
          </span>
          <span class="truncate text-base/6 font-medium sm:text-sm/5" title={sourceName(item)}>{sourceName(item)}</span>
          <span class="line-clamp-2 text-sm/5 wrap-anywhere text-zinc-600 sm:text-[0.8125rem]/5 dark:text-zinc-400"
            >{item.summary}</span
          >
        </button>
      {/each}
    </section>
  {/if}
{/each}
{#if queue.loading}
  <p role="status" class="px-3 py-2 text-sm text-zinc-600 dark:text-zinc-400">Loading requests…</p>
{/if}
{#if queue.unavailable || queue.failed.length}
  <Alert tone="warning" class="mx-1">
    Couldn’t load some requests.
    {#each queue.failed as { source } (sourcePath(source))}
      <a
        class="block wrap-anywhere underline underline-offset-2 focus-ring"
        href={sourcePath(source)}
        onclick={onclose}
      >
        Open {sourceName(source)}
      </a>
    {/each}
    <div class="mt-2"><Button size="sm" onclick={() => queue.refresh()}>Try again</Button></div>
  </Alert>
{/if}
