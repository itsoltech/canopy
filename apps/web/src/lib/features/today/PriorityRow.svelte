<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { ui } from "@canopy/contracts";
  import { nodeRef, splitId } from "@canopy/domain/computers";
  import { awayReason } from "#lib/features/computers/computers.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { requestJson } from "#lib/shared/http.ts";
  import { decode } from "#lib/shared/wire.ts";
  import ChoiceControl from "#lib/shared/ui/ChoiceControl.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import PriorityActions from "./PriorityActions.svelte";
  import type { PlanEntry } from "@canopy/client-state/today-plan";
  import { todayPlan } from "./plan.svelte.ts";

  let {
    entry,
    current,
    class: className,
  }: {
    entry: PlanEntry;
    current: boolean;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  const id = $derived(entry.id);
  const live = $derived(overview.threads.get(id));
  const remote = $derived(splitId(id).node);

  const away = $derived(
    remote && awayReason([...overview.computers.values()].find((c) => nodeRef(c.nodeId) === remote)),
  );

  let archived = $state.raw<ui.Thread>();
  let loading = $state(false);
  let retry = $state(0);

  // The active index omits archived families. Only a visible, missing row needs a metadata read.
  $effect(() => {
    archived = undefined;
    loading = false;

    if (live || away || overview.connection !== "live") return;
    void overview.resyncs;
    void retry;
    const requested = id;
    const controller = new AbortController();
    const { signal } = controller;
    loading = true;
    void requestJson("GET", `/api/threads/${encodeURIComponent(requested)}`, undefined, 12000, signal)
      .then((response) => {
        if (signal.aborted) return;
        const result = decode(ui.GetThreadResponseSchema, response).thread;

        if (result?.id === requested && !result.deletedAt && result.status === "archived") archived = result;
      })
      .catch(() => {
        // Loss of access and deletion can both look like a missing thread. Keep the choice removable.
      })
      .finally(() => {
        if (!signal.aborted) loading = false;
      });

    return () => controller.abort();
  });

  const thread = $derived(away ? undefined : (live ?? archived));

  const title = $derived(
    thread ? thread.title || "Untitled thread" : loading ? "Loading thread…" : "Thread unavailable",
  );

  const project = $derived(thread && overview.project(thread.projectId)?.name);
  const label = $derived(`Priority actions for ${title}`);
</script>

<div
  class={[
    "sidebar-row flex min-w-0 items-center gap-2 rounded-lg ps-(--sidebar-row-padding) pe-1 pointer-coarse:min-h-12 pointer-coarse:gap-4 pointer-coarse:ps-4",
    current && "bg-zinc-950/6 dark:bg-white/8",
    className,
  ]}
>
  {#if entry.day === todayPlan.date}
    <ChoiceControl
      name="priority"
      aria-label={`Mark “${title}” as ${entry.done ? "unfinished" : "done"}`}
      bind:checked={() => entry.done, (done) => todayPlan.setDone(id, done)}
    />
  {/if}
  {#if thread}
    <a
      href="/threads/{encodeURIComponent(id)}"
      aria-current={current ? "page" : undefined}
      class={[
        "min-w-0 flex-1 rounded-md py-1 focus-ring pointer-coarse:min-h-12 desktop:cursor-default",
        !current && "hover:bg-zinc-950/5 dark:hover:bg-white/5",
      ]}
    >
      <TruncatedText text={title} class={["text-base/5 sm:text-sm/5", entry.done && "text-muted line-through"]} />
      <TruncatedText
        text={thread.status === "archived" ? "Archived" : (project ?? "Unknown project")}
        class="text-sm/5 text-muted sm:text-xs/4"
      />
    </a>
  {:else}
    <div class="min-w-0 flex-1 py-2 text-sm text-muted"><TruncatedText text={title} hint={away || undefined} /></div>
    {#if !away && !loading && overview.connection === "live"}
      <IconButton icon="arrow-path" size="sm" label="Retry loading thread" onclick={() => retry++} />
    {/if}
  {/if}
  <DropdownMenu {label} placement="bottom-end">
    {#snippet trigger(props)}<IconButton {...props} icon="ellipsis-horizontal" size="sm" {label} />{/snippet}
    <PriorityActions {id} />
  </DropdownMenu>
</div>
