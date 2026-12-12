<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { provideThreadFileLinks } from "#lib/features/files/file-links.svelte.ts";
  import { formatCount, formatLocalDateTime } from "#lib/shared/format.ts";
  import Markdown from "#lib/shared/ui/markdown/Markdown.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import type { Answer } from "./results.ts";

  let {
    answer,
    reveal,
    class: className,
  }: {
    answer: Answer;
    reveal: (itemId: string) => void;
    class?: ClassValue;
  } = $props();

  provideThreadFileLinks(
    () => answer.threadId,
    () => answer.itemId,
  );

  const dollars = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 6 });

  const price = $derived.by(() => {
    if (!answer.cost) return "Unknown";
    const { usd, estimated } = answer.cost;
    const value = usd > 0 && usd < 0.000001 ? `< ${dollars.format(0.000001)}` : dollars.format(usd);

    return estimated ? `${value} estimated` : `${value} reported`;
  });

  function elapsed(ms: number | undefined) {
    if (ms === undefined) return "Unknown";

    if (ms < 1000) return new Intl.NumberFormat(undefined, { style: "unit", unit: "millisecond" }).format(ms);
    const seconds = new Intl.NumberFormat(undefined, { style: "unit", unit: "second", maximumFractionDigits: 1 });

    if (ms < 60_000) return seconds.format(ms / 1000);
    const minutes = new Intl.NumberFormat(undefined, { style: "unit", unit: "minute" });

    return `${minutes.format(Math.floor(ms / 60_000))} ${seconds.format(Math.floor(ms / 1000) % 60)}`;
  }

  const links = $derived([
    { title: "Changes", items: answer.evidence.filter((entry) => entry.kind === "change") },
    { title: "Evidence", items: answer.evidence.filter((entry) => entry.kind === "evidence") },
  ]);

  const linkStyle =
    "min-w-0 rounded-sm text-left font-medium underline decoration-zinc-400/50 underline-offset-2 focus-ring hover:decoration-current";
</script>

<div class={["flex min-w-0 flex-col gap-5", className]}>
  <div class="grid min-w-0 gap-3 text-sm/5 sm:text-(length:--type-compact)/5">
    <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-zinc-600 dark:text-zinc-400">
      <button type="button" class={[linkStyle, "text-ink"]} onclick={() => reveal(answer.itemId)}>
        Open turn {formatCount(answer.ordinal)}
      </button>
      {#if answer.completedAt !== undefined}<span>{formatLocalDateTime(new Date(answer.completedAt))}</span>{/if}
      {#if answer.model}<TruncatedText text={answer.model} />{/if}
    </div>
    <dl class="flex flex-wrap gap-x-5 gap-y-2 tabular-nums">
      <div>
        <dt class="text-zinc-600 dark:text-zinc-400">Turn duration</dt>
        <dd class="font-medium">
          {elapsed(answer.durationMs)}
        </dd>
      </div>
      <div>
        <dt class="text-zinc-600 dark:text-zinc-400">Cost in final report (USD)</dt>
        <dd class="font-medium">{price}</dd>
      </div>
    </dl>
    {#if answer.evidence.length}
      <div class="grid min-w-0 grid-cols-2 gap-2">
        {#each links as group (group.title)}
          {#if group.items.length}
            <Disclosure summaryClass="py-1 font-medium pointer-coarse:py-2">
              {#snippet summary()}{group.title} ({formatCount(group.items.length)}){/snippet}
              <ol class="grid min-w-0 list-decimal gap-1 pl-8 marker:text-zinc-500">
                {#each group.items as item (item.itemId)}
                  <li>
                    <button
                      type="button"
                      class={[linkStyle, "max-w-full py-1 wrap-anywhere pointer-coarse:min-h-12"]}
                      onclick={() => reveal(item.itemId)}>{item.label}</button
                    >
                  </li>
                {/each}
              </ol>
            </Disclosure>
          {/if}
        {/each}
      </div>
    {/if}
    {#if answer.partial}
      <p class="text-zinc-600 dark:text-zinc-400">Open the turn for earlier activity.</p>
    {/if}
  </div>
  <div class="border-t border-divider pt-5">
    <Markdown text={answer.text} />
  </div>
</div>
