<script lang="ts">
  import type { BranchGroup, ResearchIndex } from "@canopy/ui/autoresearch-explorer";
  import type { ClassValue } from "svelte/elements";

  let {
    group,
    index,
    class: className,
  }: {
    group: BranchGroup;
    index: ResearchIndex;
    class?: ClassValue;
  } = $props();

  // Groups partition the visible scope. A path can skip intervening subtrees.
  const totals = $derived.by(() => {
    const { first, count, scope } = group;
    const start = index.offset(first.index);

    const trials =
      scope.pathTo === undefined
        ? index.order.slice(start, start + count)
        : index.path(scope.last ?? scope.pathTo, first.index);

    let positive = 0;
    let negative = 0;
    let other = 0;

    for (const t of trials) {
      if (!t.index || t.decision === "pending") continue;

      if (t.decision === "supported" || t.decision === "improved" || t.decision === "qualified") positive++;
      else if (t.decision === "guardrail" || t.decision === "contradicted") negative++;
      else other++;
    }

    return { positive, negative, other };
  });

  const measure = $derived(index.config.mode === "measure");

  const label = $derived(
    [
      (measure ? "New best" : "Supported") + " " + totals.positive.toLocaleString(),
      (measure ? "No new best" : "Uncertain") + " " + totals.other.toLocaleString(),
      (measure ? "Outside limit" : "Contradicted") + " " + totals.negative.toLocaleString(),
    ].join(" · "),
  );
</script>

<span class={["grid w-32 shrink-0 content-center gap-1.5 px-2 text-xs/4 text-muted", className]} title={label}>
  {#if totals.positive + totals.negative + totals.other}
    <span class="truncate">{measure ? "New best" : "Supported"} · {totals.positive.toLocaleString()}</span>
    <span class="flex h-1.5 gap-px overflow-hidden rounded-full" aria-hidden="true">
      {#if totals.positive}<span class="bg-emerald-600 dark:bg-emerald-400" style:flex-grow={totals.positive}
        ></span>{/if}
      {#if totals.other}<span class="bg-zinc-300 dark:bg-zinc-600" style:flex-grow={totals.other}></span>{/if}
      {#if totals.negative}<span class="bg-amber-600 dark:bg-amber-400" style:flex-grow={totals.negative}></span>{/if}
    </span>
  {/if}
</span>
