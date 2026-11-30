<script lang="ts">
  import { onDestroy } from "svelte";
  import { SvelteMap, SvelteSet } from "svelte/reactivity";
  import type { ui } from "@canopy/contracts";
  import { paletteEmptyClass, paletteListClass, paletteRowClass } from "#lib/features/commands/palette-style.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { pathSeparator } from "#lib/features/overview/workers.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import ChoiceControl from "#lib/shared/ui/ChoiceControl.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import type { DirectoryListing } from "./directory-listing.svelte.ts";
  import StepHeader from "./StepHeader.svelte";

  let {
    worker,
    listing,
    parent,
    busy = $bindable(false),
    onadd,
    ondone,
    onback,
    onclose,
  }: {
    worker: ui.Worker;
    listing: DirectoryListing;
    parent: string;
    busy?: boolean;
    onadd: (directory: string) => Promise<ui.AddProjectResponse>;
    ondone: (results: ui.AddProjectResponse[]) => void;
    onback: () => void;
    onclose: () => void;
  } = $props();

  const id = $props.id();
  const overview = useOverview();
  let heading = $state<HTMLHeadingElement>();
  const selected = new SvelteSet<string>();
  const saved = new SvelteMap<string, ui.AddProjectResponse>();
  const errors = new SvelteMap<string, string>();
  let closed = false;

  onDestroy(() => (closed = true));

  const loaded = $derived(!listing.loading && listing.requestedPath === parent ? listing.current : undefined);
  const readError = $derived(listing.requestedPath === parent ? listing.error : undefined);

  const addedPaths = $derived(
    new Set(
      overview.projects.flatMap((project) =>
        project.kind === "scratch"
          ? []
          : project.workspaces.flatMap((workspace) => (workspace.workerId === worker.id ? [workspace.rootPath] : [])),
      ),
    ),
  );

  const added = (path: string) => saved.has(path) || addedPaths.has(path);

  const repositories = $derived.by(() => {
    if (!loaded) return [];
    const sep = pathSeparator(worker.os);
    const prefix = loaded.path.endsWith(sep) ? loaded.path : loaded.path + sep;

    return loaded.names.flatMap((name) => (loaded.git.has(name) ? [{ name, path: prefix + name }] : []));
  });

  const available = $derived(repositories.map((repo) => repo.path).filter((path) => !added(path)));
  const empty = $derived(loaded?.git.size === 0);

  const targets = $derived(
    empty && loaded && !added(loaded.path) ? [loaded.path] : available.filter((path) => selected.has(path)),
  );

  const failures = $derived([...errors].filter(([path]) => !added(path)));

  const disabledReason = $derived.by(() => {
    if (readError) return "Choose another directory.";

    if (!loaded) return "Reading directories…";

    if (targets.length) return undefined;

    return available.length ? "Select a repository." : "Already added";
  });

  $effect(() => {
    void listing.open(parent);
  });

  $effect(() => heading?.focus());

  function selectAll(checked: boolean) {
    selected.clear();

    if (!checked) return;

    for (const path of available) selected.add(path);
  }

  async function submit() {
    if (busy || !targets.length) return;
    const paths = targets;
    busy = true;

    try {
      for (const path of paths) {
        if (closed) return;

        if (added(path)) continue;
        errors.delete(path);

        try {
          saved.set(path, await onadd(path));
          selected.delete(path);
        } catch (cause) {
          errors.set(path, cause instanceof Error ? cause.message : String(cause));
        }
      }
    } finally {
      if (!closed) busy = false;
    }

    if (!closed && paths.every((path) => added(path))) ondone([...saved.values()]);
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.isComposing || event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    void submit();
  }
</script>

<div role="presentation" class="contents" {onkeydown}>
  <StepHeader
    {onback}
    {onclose}
    onsubmit={submit}
    actionLabel={empty ? "Add directory" : "Add selected"}
    {disabledReason}
    {busy}
    modifiedEnter
    class="max-sm:gap-1 max-sm:px-2"
  >
    <h2
      bind:this={heading}
      tabindex="-1"
      aria-describedby="{id}-location"
      class="min-w-0 flex-1 text-base/tight font-medium wrap-anywhere focus:outline-none sm:text-sm"
    >
      Git repositories
    </h2>
  </StepHeader>

  <div id="{id}-location" class="shrink-0 border-b border-divider px-4 py-2 text-sm/5 sm:text-xs/4">
    <TruncatedText text={worker.name} class="font-medium" />
    <TruncatedText text={loaded?.path ?? parent} class="font-mono text-muted" />
  </div>

  {#if repositories.length}
    <div
      class="flex shrink-0 items-center justify-between gap-3 border-b border-divider px-4 py-2 text-base/6 sm:text-sm/5"
    >
      <label class="flex items-center gap-2.5">
        <ChoiceControl
          name="select-repositories"
          checked={targets.length > 0 && targets.length === available.length}
          indeterminate={targets.length > 0 && targets.length < available.length}
          disabled={busy || !available.length}
          onchange={(event) => selectAll(event.currentTarget.checked)}
        />
        Select all
      </label>
      <span role="status" class="text-sm/5 text-muted tabular-nums sm:text-xs/4">{targets.length} selected</span>
    </div>
  {/if}

  <div class={paletteListClass}>
    {#if !busy && failures.length}
      <div class="space-y-1 px-2.5 py-2 text-sm/5 sm:text-xs/4">
        <p role="alert" class="text-rose-700 dark:text-rose-400">
          Could not add {failures.length === 1 ? "one directory" : `${failures.length} directories`}. Check the details
          and retry.
        </p>
        <Disclosure>
          {#snippet summary()}Show details{/snippet}
          <ul class="space-y-1 py-1 text-muted">
            {#each failures as [path, message] (path)}
              <li class="wrap-anywhere"><span class="font-mono">{path}</span> · {message}</li>
            {/each}
          </ul>
        </Disclosure>
      </div>
    {/if}

    {#if readError || empty}
      <div class={[paletteEmptyClass, "flex flex-col items-center gap-3"]}>
        <p role="status" class="wrap-anywhere">{readError ?? "No Git repositories in this directory."}</p>
        {#if loaded && added(loaded.path)}<p class="text-sm">Already added</p>{/if}
        <Button size="sm" onclick={onback} disabled={busy}>Choose directory</Button>
      </div>
    {:else if !loaded}
      <p role="status" class={paletteEmptyClass}>Reading directories…</p>
    {:else}
      <ul aria-label="Git repositories">
        {#each repositories as repository (repository.path)}
          {@const exists = added(repository.path)}
          {@const chosen = !exists && selected.has(repository.path)}
          {@const status = saved.has(repository.path)
            ? "Added"
            : exists
              ? "Already added"
              : errors.has(repository.path)
                ? "Could not add"
                : ""}
          <li>
            <label
              data-active={chosen || undefined}
              class={[paletteRowClass, exists || busy ? "opacity-70" : "hover:bg-hover"]}
            >
              <ChoiceControl
                name="repository"
                value={repository.path}
                checked={chosen}
                disabled={exists || busy}
                onchange={(event) =>
                  event.currentTarget.checked ? selected.add(repository.path) : selected.delete(repository.path)}
              />
              <span class="grid min-w-0 flex-1 gap-0.5">
                <TruncatedText text={repository.name} />
                <TruncatedText text={repository.path} class="font-mono text-sm/5 text-muted sm:text-xs/4" />
              </span>
              {#if status}<span class="shrink-0 text-sm/5 text-muted sm:text-xs/4">{status}</span>{/if}
            </label>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</div>
