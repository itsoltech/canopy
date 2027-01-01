<script lang="ts">
  import type { ResearchTrial } from "@canopy/domain/autoresearch";
  import { loadTrials } from "@canopy/ui/autoresearch-client";
  import { untrack, type Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import { request } from "./api.ts";

  let {
    id,
    trial,
    reference,
    implementing,
    children,
    class: className,
  }: {
    id: string;
    trial: ResearchTrial;
    reference?: ResearchTrial | undefined;
    implementing?: boolean | undefined;
    children: Snippet<[ResearchTrial, ResearchTrial | undefined]>;
    class?: ClassValue;
  } = $props();

  // A new index revision elsewhere in the tree does not invalidate completed details.
  // The implementer can supply files and parameters while the decision is still pending.
  const preparing = $derived(!!implementing && (trial.decision === "pending" || reference?.decision === "pending"));

  const key = $derived(
    `${id}:${trial.index}:${trial.decision}:${trial.workerId}:${reference?.index}:${reference?.decision}:${preparing}`,
  );

  let loaded = $state.raw<{ key: string; rows: ReadonlyMap<number, ResearchTrial> }>();
  let failed = $state("");
  let attempt = $state(0);
  const rows = $derived(loaded?.key === key ? loaded.rows : undefined);
  const detail = $derived(trial.brief ? rows?.get(trial.index) : trial);
  const other = $derived(reference?.brief ? rows?.get(reference.index) : reference);

  $effect(() => {
    void attempt;
    const requested = key;
    const indices = untrack(() => [trial, reference].flatMap((t) => (t?.brief ? [t.index] : [])));
    failed = "";

    if (!indices.length) return;
    const controller = new AbortController();
    const { signal } = controller;

    void loadTrials(request, id, indices, signal)
      .then((trials) => {
        if (signal.aborted) return;
        const results = new Map(trials.map((t) => [t.index, t]));

        if (indices.some((index) => !results.has(index))) failed = requested;
        else loaded = { key: requested, rows: results };
      })
      .catch(() => {
        if (!signal.aborted) failed = requested;
      });

    return () => controller.abort();
  });
</script>

<div class={["grid min-w-0 grid-cols-1 gap-4", className]}>
  {#if detail && (!reference || other)}
    {@render children(detail, other)}
  {:else if failed === key}
    <div role="alert" class="flex flex-wrap items-center gap-2">
      Could not load round details.
      <Button size="sm" onclick={() => attempt++}>Retry</Button>
    </div>
  {:else}
    <p role="status" class="text-sm/5 text-muted">Loading round details…</p>
  {/if}
</div>
