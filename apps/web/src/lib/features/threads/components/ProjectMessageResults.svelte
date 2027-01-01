<script lang="ts">
  import { untrack } from "svelte";
  import { create } from "@bufbuild/protobuf";
  import { ui } from "@canopy/contracts";
  import { plural } from "@canopy/domain/humanize";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import ResearchThreadFilter from "#lib/features/navigation/ResearchThreadFilter.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { requestJson } from "#lib/shared/http.ts";
  import { decode, encode } from "#lib/shared/wire.ts";
  import { formatDateTime, isoDateTime } from "#lib/shared/format.ts";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import ProjectMark from "#lib/shared/ui/ProjectMark.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import { rise } from "#lib/shared/ui/motion.ts";
  import TaskMark from "../tasks/TaskMark.svelte";
  import { openProjectMessage } from "../project-message-jump.svelte.ts";

  let {
    query,
    initialProjectId,
    onchoose,
  }: {
    query: string;
    initialProjectId?: string | undefined;
    onchoose: () => void;
  } = $props();

  const overview = useOverview();
  const capabilities = useGatewayCapabilities();
  const projects = $derived(overview.ownProjects.map(({ id, name }) => ({ value: id, label: name, tooltip: name })));
  let selected = $state(untrack(() => initialProjectId));
  const projectId = $derived(projects.find((p) => p.value === selected)?.value ?? "");
  const phrase = $derived(query.trim().normalize());
  const tooLong = $derived(Array.from(phrase).length > 256);
  let includeArchived = $state(false);
  const includeAutoresearch = $derived(devicePreferences.view.includeAutoresearch);
  let deletions = $state(0);
  let matches = $state.raw<ui.ProjectMessageMatch[]>([]);
  let next = $state("");
  let loading = $state(false);
  let previousHeight = $state(0);
  let failed = $state(false);
  let controller: AbortController | undefined;
  let list = $state<HTMLDivElement>();

  async function load(signal: AbortSignal) {
    loading = true;
    failed = false;
    const schema = ui.SearchProjectMessagesRequestSchema;

    const body = encode(
      schema,
      create(schema, { projectId, query: phrase, includeArchived, includeAutoresearch, pageToken: next }),
    );

    try {
      const response = await requestJson("POST", "/api/threads/search-messages", body, 15_000, signal);

      if (signal.aborted) return;
      const page = decode(ui.SearchProjectMessagesResponseSchema, response);
      matches = [...matches, ...page.matches];
      next = page.nextPageToken;
    } catch {
      if (!signal.aborted) failed = true;
    } finally {
      if (!signal.aborted) loading = false;
    }
  }

  $effect(() =>
    overview.subscribe(({ change }) => {
      if (
        change.case === "thread" &&
        change.value.deletedAt &&
        (!change.value.projectId || change.value.projectId === projectId)
      )
        deletions++;
    }),
  );

  $effect(() => {
    // Drop the previous page synchronously. An old response must never land in a new search.
    void includeArchived;
    void includeAutoresearch;
    void deletions;
    void capabilities?.clientPreferencesScope;
    matches = [];
    next = "";
    failed = false;
    loading = false;

    if (!projectId || !phrase || tooLong) return;

    // Keep the search field in place while replacing the list, even when the previous page was scrolled.
    previousHeight = untrack(() => {
      list?.scrollTo(0, 0);

      return list?.offsetHeight ?? 0;
    });
    loading = true;
    const request = new AbortController();
    controller = request;
    const { signal } = request;
    const timer = setTimeout(() => void load(signal), 300);

    return () => {
      clearTimeout(timer);
      request.abort();
    };
  });

  function more() {
    if (controller && !loading) void load(controller.signal);
  }
</script>

<div class="min-w-0 space-y-3">
  <div class="grid min-w-0 grid-cols-1 gap-2">
    <Select
      name="project"
      aria-label="Project"
      placeholder="Choose a project"
      options={projects}
      value={projectId}
      onchange={(id) => (selected = id)}
      class="min-w-0"
    >
      {#snippet leading(option)}
        {@const project = overview.project(option.value)}
        <ProjectMark
          name={option.label}
          kind={project?.kind}
          color={project?.color}
          imageBase64={project?.imageBase64}
        />
      {/snippet}
    </Select>
    <div class="flex flex-wrap gap-x-4 gap-y-2">
      <Checkbox name="archive" label="Include archived threads" bind:checked={includeArchived} class="items-center" />
      <ResearchThreadFilter />
    </div>
  </div>
  {#if overview.computers.size}
    <p class="text-sm text-zinc-500 sm:text-xs dark:text-zinc-400">Search includes threads on this computer only.</p>
  {/if}

  <div
    role="status"
    class="flex items-center gap-2 text-sm/5 text-zinc-600 empty:hidden sm:text-xs/5 dark:text-zinc-400"
  >
    {#if tooLong}
      Use 256 characters or fewer.
    {:else if projectId && phrase}
      {#if failed}
        Could not search messages.
        <Button size="sm" onclick={more}>Retry</Button>
      {:else if loading || matches.length}
        <span aria-hidden="true"><TaskMark status={loading ? "in_progress" : "completed"} live={loading} /></span>
        {#if loading}
          {matches.length ? "Loading more messages…" : "Searching messages…"}
        {:else}
          {next ? `Showing ${plural(matches.length, "message")}` : plural(matches.length, "message")}
        {/if}
      {:else}
        No matching messages
      {/if}
    {/if}
  </div>

  <div
    bind:this={list}
    class="-mx-2 max-h-[min(25rem,48dvh)] scroll-stable overflow-y-auto overscroll-contain"
    class:hidden={!matches.length && !(loading && previousHeight)}
    style:height={loading && !matches.length && previousHeight ? `${previousHeight}px` : undefined}
    aria-busy={loading}
  >
    {#each matches as hit (hit)}
      <button
        type="button"
        class="grid w-full min-w-0 grid-cols-1 gap-1 rounded-lg px-2 py-3 text-left text-base/6 focus-ring -outline-offset-2 hover:bg-zinc-950/5 sm:text-sm/5 dark:hover:bg-white/5"
        onclick={() => {
          onchoose();
          void openProjectMessage(hit);
        }}
      >
        <span class="flex min-w-0 items-center gap-2">
          <TruncatedText text={hit.threadTitle || "Untitled"} class="font-medium" />
          {#if hit.archived}<Badge compact>Archived</Badge>{/if}
        </span>
        <span class="flex flex-wrap justify-between gap-x-2 text-sm/5 text-zinc-500 sm:text-xs/4 dark:text-zinc-400">
          <span>{hit.agent ? "Agent" : "You"}</span>
          <time datetime={isoDateTime(hit.occurredAt)}>{formatDateTime(hit.occurredAt)}</time>
        </span>
        <span class="wrap-anywhere text-zinc-700 dark:text-zinc-300"
          >{hit.before}<mark
            class="rounded-sm bg-amber-200 font-medium text-zinc-950 dark:bg-amber-300/30 dark:text-white"
            >{hit.match}</mark
          >{hit.after}</span
        >
      </button>
    {/each}
    {#if next && !failed}
      <div class="px-2 pt-2" in:rise>
        <Button class="w-full" disabled={loading} onclick={more}>Load more</Button>
      </div>
    {/if}
  </div>
</div>
