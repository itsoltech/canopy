<script lang="ts">
  import { timestampFromMs } from "@bufbuild/protobuf/wkt";
  import { needsYou } from "@canopy/domain/thread-activity";
  import { goto } from "$app/navigation";
  import { queries, revalidateEvery } from "#lib/shared/queries.svelte.ts";
  import type { ResearchSummary } from "@canopy/domain/autoresearch";
  import { roundLabel } from "@canopy/ui/autoresearch";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { formatAge, formatLocalDateTime } from "#lib/shared/format.ts";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import LiveTime from "#lib/shared/ui/LiveTime.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import { statusLook } from "#lib/shared/ui/status.ts";
  import StatusDot from "#lib/shared/ui/StatusDot.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import { draftHref, type ResearchDraft } from "./drafts.svelte.ts";
  import { runHref, type ResearchApi } from "./api.ts";

  let {
    id,
    draftId,
    drafts,
    api,
    refresh,
    class: className,
  }: {
    id: string;
    draftId: string;
    drafts: readonly ResearchDraft[];
    api: ResearchApi;
    refresh: () => void;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();

  let cursors = $state.raw<string[]>([]);
  const page = $derived(cursors.length ? api.history(cursors.at(-1)) : api.list);
  const runs = $derived(page.data?.runs ?? []);
  const loading = $derived(!page.snapshot.loaded && !page.snapshot.error);
  const failed = $derived(!!page.snapshot.error);
  const next = $derived(page.data?.next);

  $effect(() => {
    if (cursors.length) return revalidateEvery(page.key, 10000);
  });

  function turn(direction: string) {
    if (direction === "older" && next) cursors = [...cursors, next];
    else if (direction === "newer") cursors = cursors.slice(0, -1);
    else if (direction.startsWith("draft:")) void goto(draftHref(direction.slice(6)));
    else void goto(runHref(direction));
  }

  function reload() {
    if (cursors.length) queries.invalidate(page.key);
    refresh();
  }

  function needsInput(run: ResearchSummary) {
    if (run.status !== "running" && run.status !== "paused") return false;

    return [run.threadId, run.reviewThreadId, run.implementerThreadId].some((id) => {
      const thread = id && overview.threads.get(id);

      return thread && !thread.deletedAt && needsYou(thread);
    });
  }

  function draftStatus(draft: ResearchDraft) {
    const thread = draft.turn?.reply.threadId;

    return draft.turn?.reply.status === "running" && thread && overview.threads.get(thread)?.status === "waiting_input"
      ? "Needs input"
      : draft.status;
  }

  function draftContext(draft: ResearchDraft) {
    return [overview.project(draft.fields?.projectId ?? "")?.name, draft.fields?.selected?.model]
      .filter(Boolean)
      .join(" · ");
  }

  const groups = $derived.by(() => {
    const waiting: ResearchSummary[] = [];
    const ongoing: ResearchSummary[] = [];
    const finished: ResearchSummary[] = [];

    for (const run of runs) {
      if (needsInput(run)) waiting.push(run);
      else if (run.status === "running" || run.status === "paused") ongoing.push(run);
      else finished.push(run);
    }

    return [
      { label: "Needs you", entries: waiting },
      { label: "In progress", entries: ongoing },
      { label: "Finished", entries: finished },
    ];
  });

  function context(run: ResearchSummary) {
    return [
      run.config.scenarioPath ? "Scenario file" : run.config.mode === "measure" ? run.config.metric : "Web sources",
      overview.project(run.config.projectId)?.name,
      run.workerName,
    ]
      .filter(Boolean)
      .join(" · ");
  }
</script>

{#snippet entry(
  href: string,
  current: boolean,
  title: string,
  detail: string,
  updated: number,
  item: { run: ResearchSummary } | { status: string },
)}
  <li>
    <a
      class="grid grid-cols-1 gap-1 rounded-lg p-2 text-sm/5 focus-ring -outline-offset-2 hover:bg-hover aria-[current=page]:bg-hover"
      {href}
      aria-current={current ? "page" : undefined}
    >
      <p class="line-clamp-2 font-medium wrap-anywhere" {title}>{title}</p>
      {#if detail}<div class="text-xs/4 text-muted"><TruncatedText text={detail} /></div>{/if}
      <div class="flex flex-wrap items-center gap-1.5 text-xs/5 text-muted tabular-nums">
        {#if "run" in item}
          {@const run = item.run}
          {@const look = statusLook(needsInput(run) ? "waiting_input" : run.status)}
          <StatusDot tone={look.tone} active={look.active} />
          <span class="grow">{look.label}</span>
          <span>{roundLabel(run)}</span>
        {:else}
          <span class="grow">{item.status}</span>
        {/if}
        <time datetime={new Date(updated).toISOString()} title={formatLocalDateTime(new Date(updated))}>
          <LiveTime active format={(now) => formatAge(timestampFromMs(updated), now)} />
        </time>
      </div>
    </a>
  </li>
{/snippet}

<nav
  aria-label="Run history"
  class={[
    "flex min-h-0 min-w-0 flex-col gap-2 border-b border-divider px-3 pb-2 @4xl/split:border-r @4xl/split:border-b-0 @4xl/split:bg-surface @4xl/split:pt-4",
    className,
  ]}
>
  <div class="flex min-w-0 items-center gap-2">
    <h2 class="min-w-0 flex-1 pl-2 text-sm/6 font-semibold @max-4xl/split:hidden">Runs</h2>
    <div class="min-w-0 flex-1 @4xl/split:hidden">
      {#key page.key}
        <Select
          inline="muted"
          name="run"
          aria-label="Run history"
          placeholder={drafts.length
            ? "Drafts and runs"
            : loading
              ? "Loading runs…"
              : failed
                ? "Could not load runs"
                : cursors.length
                  ? `Run history · Page ${(cursors.length + 1).toLocaleString()}`
                  : runs.length
                    ? "Recent runs"
                    : "No runs yet"}
          disabled={!drafts.length && !runs.length && !cursors.length}
          value=""
          options={[
            ...drafts.map((draft) => ({
              value: "draft:" + draft.id,
              group: "Drafts",
              label: draft.title,
              online: !draft.error && (draft.sending || draft.turn?.reply.status === "running"),
              status: draftStatus(draft),
              description: draftContext(draft),
            })),
            ...(cursors.length ? [{ value: "newer", label: "Show newer runs" }] : []),
            ...runs.map((run) => ({
              value: run.id,
              label: run.config.question,
              tooltip: run.config.question,
              online: run.status === "running",
              status: needsInput(run) ? "Needs input" : id === run.id ? "Current run" : statusLook(run.status).label,
              description: [formatLocalDateTime(new Date(run.updatedAt)), context(run)].join(" · "),
            })),
            ...(next ? [{ value: "older", label: "Show older runs" }] : []),
          ]}
          onchange={turn}
        />
      {/key}
    </div>
    <IconButton icon="arrow-path" label="Refresh runs" size="sm" onclick={reload} />
    <ButtonLink href="/autoresearch?create=1" icon="plus" size="sm">New run</ButtonLink>
  </div>
  {#if failed}
    <p role="alert" class="px-1 text-sm/5 text-rose-700 dark:text-rose-400">
      Could not load recent runs. Refresh to try again.
    </p>
  {/if}
  {#if next || cursors.length}
    <div class="flex items-center justify-between gap-1 pr-3 text-xs/5 text-muted tabular-nums @max-4xl/split:hidden">
      <IconButton
        icon="chevron-left"
        label="Show newer runs"
        size="sm"
        disabled={!cursors.length}
        onclick={() => turn("newer")}
      />
      <span>Page {(cursors.length + 1).toLocaleString()}</span>
      <IconButton
        icon="chevron-right"
        label="Show older runs"
        size="sm"
        disabled={!next}
        onclick={() => turn("older")}
      />
    </div>
  {/if}
  {#key page.key}
    <div class="min-h-0 overflow-y-auto overscroll-contain pb-4 @max-4xl/split:hidden">
      {#if drafts.length}
        <section class="mt-1">
          <h3 class="px-2 pb-1 text-xs/5 font-medium text-muted">Drafts in this tab</h3>
          <ul role="list" class="grid grid-cols-1 gap-0.5">
            {#each drafts as draft (draft.id)}
              {@render entry(
                draftHref(draft.id),
                draftId === draft.id,
                draft.title,
                draftContext(draft),
                draft.updated,
                { status: draftStatus(draft) },
              )}
            {/each}
          </ul>
        </section>
      {/if}
      {#each groups as group (group.label)}
        {#if group.entries.length}
          <section class="mt-4 first:mt-1">
            <h3 class="px-2 pb-1 text-xs/5 font-medium text-muted">{group.label}</h3>
            <ul role="list" class="grid grid-cols-1 gap-0.5">
              {#each group.entries as run (run.id)}
                {@render entry(runHref(run.id), id === run.id, run.config.question, context(run), run.updatedAt, {
                  run,
                })}
              {/each}
            </ul>
          </section>
        {/if}
      {/each}
      {#if !drafts.length && !runs.length && !failed}
        <p role="status" class="px-2 py-2 text-sm/5 text-muted">{loading ? "Loading runs…" : "No runs yet"}</p>
      {/if}
    </div>
  {/key}
</nav>
