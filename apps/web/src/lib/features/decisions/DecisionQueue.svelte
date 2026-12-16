<script lang="ts">
  import { tick } from "svelte";
  import { MediaQuery, SvelteSet } from "svelte/reactivity";
  import { FileIntake, provideFileIntake } from "#lib/features/attachments/file-intake.svelte.ts";
  import FileDropOverlay from "#lib/features/attachments/FileDropOverlay.svelte";
  import TaskMark from "#lib/features/threads/tasks/TaskMark.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { rise } from "#lib/shared/ui/motion.ts";
  import { compareDecisions, sourceName, sourcePath, type Decision } from "./decision.ts";
  import DecisionForm from "./DecisionForm.svelte";
  import DecisionList from "./DecisionList.svelte";
  import DecisionSource from "./DecisionSource.svelte";
  import { useDecisionQueue } from "./queue.svelte.ts";

  let { busy = $bindable(false), onclose }: { busy: boolean; onclose: () => void } = $props();

  const wide = new MediaQuery("(min-width: 48rem)");
  const queue = useDecisionQueue();
  const intake = provideFileIntake(new FileIntake());
  const visited = new SvelteSet<string>();
  let selected = $state.raw<Decision>();
  let result = $state<"answered" | "expired" | "closed">();
  let detail = $state<HTMLElement>();
  let list = $state<HTMLElement>();
  let mobileDetail = $state(false);
  const current = $derived(queue.decisions.find((d) => d.key === selected?.key));

  const next = $derived.by(() => {
    const anchor = selected;

    if (!anchor) return undefined;
    const rest = queue.decisions.filter((d) => d.key !== anchor.key);

    return rest.find((d) => compareDecisions(d, anchor) > 0) ?? rest[0];
  });

  const missing = $derived(
    queue.unavailable || queue.failed.some(({ source }) => selected && sourcePath(source) === sourcePath(selected)),
  );

  const empty = $derived(
    !selected && !queue.loading && !queue.unavailable && !queue.failed.length && !queue.decisions.length,
  );

  function choose(decision: Decision, focus = true) {
    if (busy) return;

    selected = decision;
    result = undefined;
    visited.add(decision.key);
    mobileDetail = focus;
    void tick().then(() => {
      if (detail) detail.scrollTop = 0;

      if (focus) detail?.focus({ preventScroll: true });
      list?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
    });
  }

  // Never advance under the pointer when an answer or a cancellation removes the selected form.
  $effect(() => {
    if (wide.current && !selected && !queue.loading && queue.decisions[0]) choose(queue.decisions[0], false);
  });

  function settle(outcome: NonNullable<typeof result>) {
    if (!selected) return;

    result = outcome;
    queue.settle(selected.key);
    void tick().then(() => detail?.focus());
  }

  function reviewNext() {
    if (next) choose(next);
  }

  function showList() {
    mobileDetail = false;
    void tick().then(() => (list?.querySelector<HTMLElement>('[aria-current="true"]') ?? list)?.focus());
  }
</script>

<div class="flex h-(--window-safe-height) min-h-0 flex-col sm:h-[min(44rem,86dvh,var(--window-safe-height))]">
  <header class="flex shrink-0 items-center gap-2 border-b border-divider px-4 pt-5 pb-3 sm:py-3 sm:pl-6">
    {#if !wide.current && mobileDetail}
      <IconButton icon="chevron-left" label="Show list" disabled={busy} onclick={showList} />
    {/if}
    <span class="min-w-0 flex-1 text-lg/7 font-semibold">Decisions</span>
    {#if current && next && (wide.current || mobileDetail)}
      <Button size="sm" variant="ghost" disabled={busy} onclick={reviewNext}>Review next</Button>
    {/if}
    <IconButton icon="x-mark" label="Close" disabled={busy} onclick={onclose} />
  </header>
  {#if empty}
    <p role="status" class="m-auto p-6 text-sm text-zinc-600 dark:text-zinc-400">No open requests</p>
  {:else}
    <div class="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[18rem_minmax(0,1fr)]">
      <aside
        class={[
          "min-h-0 overflow-y-auto overscroll-contain p-2 pb-6 md:border-r md:border-divider",
          !wide.current && mobileDetail && "hidden",
        ]}
        aria-label="Open requests"
        bind:this={list}
        tabindex="-1"
        inert={busy}
      >
        <DecisionList {queue} current={current?.key} onselect={choose} {onclose} />
      </aside>
      <section
        class={[
          "relative min-h-0 overflow-y-auto overscroll-contain p-5 pb-8 outline-none md:p-6",
          !wide.current && !mobileDetail && "hidden",
        ]}
        aria-label={current ? sourceName(current) : "Request details"}
        tabindex="-1"
        bind:this={detail}
        {@attach intake.zone}
      >
        {#if current && !busy}
          <DecisionSource decision={current} now={queue.now} {onclose} />
        {:else if selected && !busy && !missing && queue.canOpen(selected)}
          <DecisionSource decision={selected} {onclose} />
        {/if}
        {#if busy || result || (selected && !current)}
          <div class="grid justify-items-start gap-4">
            <p role="status" class="flex items-center gap-2 text-base/6 font-medium">
              {#if busy || result === "answered"}
                <TaskMark status={busy ? "in_progress" : "completed"} live />
                {busy ? "Sending answer…" : "Request resolved"}
              {:else if result === "expired" || (selected?.expiresAt && selected.expiresAt <= queue.now)}
                This request expired.
              {:else if !result && missing}
                This request is unavailable. Check the list to try again.
              {:else}
                This request is no longer open.
              {/if}
            </p>
            {#if !busy}
              {#if next}
                <Button variant="primary" onclick={reviewNext}>Review next</Button>
              {:else if !queue.loading && !missing}
                <p class="text-sm text-zinc-600 dark:text-zinc-400">No other requests</p>
              {/if}
            {/if}
          </div>
        {/if}
        {#each queue.decisions.filter((d) => visited.has(d.key)) as decision (decision.key)}
          <div hidden={busy || current?.key !== decision.key} in:rise>
            <DecisionForm {decision} onbusy={(value) => (busy = value)} onsettled={settle} onrefresh={queue.refresh} />
          </div>
        {/each}
        <FileDropOverlay {intake} />
      </section>
    </div>
  {/if}
</div>
