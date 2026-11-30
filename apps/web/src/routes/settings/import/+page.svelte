<script lang="ts">
  import SettingsTopics from "#lib/features/settings/SettingsTopics.svelte";
  import SettingsHeading from "#lib/features/settings/SettingsHeading.svelte";
  import { onMount, tick, untrack } from "svelte";
  import { useSettingsRoute } from "#lib/features/settings/settings-route.ts";
  import ImportCategory from "#lib/features/imports/ImportCategory.svelte";
  import ImportConfirmation from "#lib/features/imports/ImportConfirmation.svelte";
  import ImportProblem from "#lib/features/imports/ImportProblem.svelte";
  import { libraryCategories } from "#lib/features/imports/library-categories.ts";
  import { canPreviewImport } from "#lib/features/imports/import-suggestion.ts";
  import { counted } from "#lib/features/imports/labels.ts";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import ImportFilters from "#lib/features/imports/ImportFilters.svelte";
  import ImportLibrary from "#lib/features/imports/ImportLibrary.svelte";
  import ImportProjects from "#lib/features/imports/ImportProjects.svelte";
  import ImportOverview from "#lib/features/imports/ImportOverview.svelte";
  import ImportSelectionBar from "#lib/features/imports/ImportSelectionBar.svelte";
  import ImportThreadList from "#lib/features/imports/ImportThreadList.svelte";
  import ImportRunRow from "#lib/features/imports/ImportRunRow.svelte";
  import { ImportRunsState } from "#lib/features/imports/import-runs.svelte.ts";
  import { ImportState } from "#lib/features/imports/import-state.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import ImportScanForm from "#lib/features/imports/ImportScanForm.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import Skeleton from "#lib/shared/ui/Skeleton.svelte";

  /**
   * Settings → Import (docs/import.md): review the data found on one of this computer's workers.
   * Linked computers import on their own Canopy.
   */
  const overview = useOverview();
  const route = useSettingsRoute();
  const imports = new ImportState();
  let addingProjects = $state(false);
  let topics: ReturnType<typeof SettingsTopics> | undefined;

  // When a run ends, the list shows the new states (Imported).
  const runs = new ImportRunsState(() => void imports.load());

  onMount(() => {
    void runs.load();

    return () => {
      runs.stop();
      imports.selectWorker("");
    };
  });

  const workers = $derived(overview.ownWorkers);
  const requestedWorker = $derived(route.url.searchParams.get("worker"));
  const preview = $derived(route.url.searchParams.get("preview") === "1");
  const selected = $derived(workers.find((worker) => worker.id === imports.workerId));
  let appliedWorker: string | null = null;
  let manualChoiceFor = $state<string | null>(null);

  const awaitingPreview = $derived(
    !!selected &&
      preview &&
      selected.id === requestedWorker &&
      manualChoiceFor !== requestedWorker &&
      canPreviewImport(selected),
  );

  const options = $derived(
    workers.map((w) => ({
      value: w.id,
      label: w.name,
      description: w.online ? undefined : "Offline",
      disabled: !w.online,
    })),
  );

  $effect(() => {
    if (requestedWorker) {
      if (appliedWorker === requestedWorker) return;
      const worker = workers.find((w) => w.id === requestedWorker);

      if (!worker) {
        untrack(() => imports.selectWorker(""));

        return;
      }

      appliedWorker = worker.id;
      untrack(() => imports.selectWorker(worker.id));

      if (!preview && worker.online && !worker.revokedAt && worker.cliImport)
        untrack(() => void imports.runScan({ source: "cached", version: worker.configVersion }));
    } else {
      appliedWorker = null;

      if (!imports.workerId)
        imports.selectWorker((workers.find(canPreviewImport) ?? workers.find((w) => w.online))?.id ?? "");
    }
  });

  // Direct loads mount again in the Settings overlay. Only its current entry can consume the preview.
  $effect(() => {
    if (!awaitingPreview || !selected) return;
    const id = selected.id;
    void route.consumeQuery("preview").then((consumed) => {
      if (
        consumed &&
        selected?.id === id &&
        requestedWorker === id &&
        manualChoiceFor !== id &&
        canPreviewImport(selected)
      )
        void imports.runScan({ source: "preview", version: selected.configVersion });
    });
  });

  function pickWorker(id: string) {
    manualChoiceFor = requestedWorker;
    appliedWorker = requestedWorker;
    imports.selectWorker(id);
  }

  function clearAll() {
    imports.selectAll(false);
    imports.library.clearChoices(imports.library.items);
  }

  async function showActivity() {
    await runs.load();
    await tick();
    topics?.selectTopic("activity");
  }

  const workerName = $derived(selected?.name || "this worker");

  const sourceProblem = $derived(
    imports.scan?.overview.some((source) => source.problem && source.problem !== "Directory not found"),
  );

  const partial = $derived(imports.scan?.truncated || !!imports.scan?.skipped || sourceProblem);
  const hasLibrary = $derived(imports.library.items.length > 0);
  const hasChoices = $derived(imports.hasThreads || hasLibrary);
  const cannotScan = $derived(!selected || !selected.online || !!selected.revokedAt || !selected.cliImport);
</script>

<SettingsHeading
  title="Import"
  description="Preview projects, threads, skills, instructions and settings on your worker."
/>
<SettingsTopics
  bind:this={topics}
  label="Import settings"
  topics={[
    { id: "new-import", label: "New import", content: newImport },
    { id: "activity", label: "Import activity", content: activity, hidden: !runs.runs.length && !runs.error },
  ]}
/>

{#snippet newImport()}
  <SettingsGroup title="Scan a worker">
    {#key imports.workerId}
      <ImportScanForm
        {imports}
        {addingProjects}
        worker={selected}
        {options}
        {pickWorker}
        {awaitingPreview}
        {cannotScan}
      />
    {/key}
    {#if workers.length === 0}
      <p class="px-4 pb-3 text-base/6 text-muted sm:text-sm/6">Add a worker in Settings → Workers to scan its files.</p>
    {:else if !selected && !workers.some((worker) => worker.online)}
      <p class="px-4 pb-3 text-base/6 text-muted sm:text-sm/6">Start a worker to scan its files.</p>
    {:else if requestedWorker && !selected}
      <p class="px-4 pb-3 text-base/6 text-muted sm:text-sm/6">Choose an online worker on this computer.</p>
    {:else if selected && cannotScan}
      <p class="px-4 pb-3 text-base/6 text-muted sm:text-sm/6">
        {selected.revokedAt
          ? "Choose a worker with an active connection."
          : !selected.online
            ? "Start this worker to scan its files."
            : "Update this worker to import its data."}
      </p>
    {:else if preview && selected && !selected.owned}
      <p class="px-4 pb-3 text-base/6 text-muted sm:text-sm/6">
        Choose a worker you own to open a preview automatically.
      </p>
    {/if}
    {#if imports.scan && !imports.scanning && imports.scan.overview.length}
      <ImportCategory
        title="Source directories"
        count={counted(imports.scan.overview.length, "directory", "directories")}
      >
        <ImportOverview overview={imports.scan.overview} t3Projects={imports.scan.projects.length} />
      </ImportCategory>
    {/if}
  </SettingsGroup>

  {#if imports.error && !imports.scan}
    <ImportProblem
      message="Could not scan this worker. Check its directories and connection, then scan again."
      detail={imports.error}
    />
  {/if}

  {#if imports.scanning || awaitingPreview}
    <p class="text-base/6 text-muted sm:text-sm/6" role="status">Reading agent data on this worker…</p>
    <Skeleton class="h-32 w-full" />
  {:else if imports.scan}
    {#if partial}
      <Alert tone="warning" title="Partial scan">
        {#if imports.scan.truncated}The scan reached its limit.{/if}
        {#if imports.scan.skipped}Canopy skipped {counted(imports.scan.skipped, "unreadable thread")}.{/if}
        {#if sourceProblem}
          Check the source directories for problems.
        {/if}
        {hasChoices || imports.scan.projects.length
          ? "Review the available items before importing."
          : "Check the source files and scan again."}
      </Alert>
    {/if}
    {#if imports.threadsError}
      <ImportProblem message="Could not load threads. Scan again to retry." detail={imports.threadsError} />
    {/if}
    {#if imports.library.error}
      <ImportProblem
        message="Could not load settings and library items. Scan again to retry."
        detail={imports.library.error}
      />
    {/if}
    {#if imports.scan.projects.length}
      {#key imports.scan.scanId}
        <ImportProjects
          scan={imports.scan}
          bind:busy={addingProjects}
          disabled={cannotScan || imports.starting}
          onadded={async () => {
            if (imports.scan) await Promise.all([imports.load(), imports.library.load(imports.scan.scanId, true)]);
          }}
        />
      {/key}
    {/if}
    {#if hasChoices}
      <SettingsGroup
        title={`Review import from ${workerName}`}
        class="wrap-anywhere"
        description="Open a group to change which items to import."
      >
        {#snippet actions()}
          <Button
            size="sm"
            variant="ghost"
            disabled={imports.filtering || imports.starting || (!imports.selectedCount && !imports.library.count)}
            onclick={clearAll}>Clear all selections</Button
          >
        {/snippet}
        <fieldset class="min-w-0 divide-y divide-divider" aria-label="Items to import" disabled={imports.starting}>
          {#if imports.hasThreads}
            <ImportCategory
              title="Threads"
              count={imports.filtering
                ? "Updating…"
                : imports.threadsError
                  ? "Unavailable"
                  : imports.result?.total
                    ? `${imports.selectedCount.toLocaleString("en")} of ${counted(imports.result.total, "match", "matches")} selected`
                    : "No matches with these filters"}
            >
              <ImportFilters {imports} />
              {#if imports.result}
                {#if imports.result.total}<ImportSelectionBar {imports} />{/if}
                <ImportThreadList {imports} />
              {:else if imports.loading}
                <Skeleton class="m-4 h-20" />
              {/if}
            </ImportCategory>
          {/if}
          {#each libraryCategories as category (category.key)}
            <ImportLibrary {category} library={imports.library} />
          {/each}
        </fieldset>
      </SettingsGroup>
      {#if imports.error}
        <ImportProblem
          message="Could not start the import. Review your selection and try again."
          detail={imports.error}
        />
      {/if}
      <ImportConfirmation {imports} disabled={cannotScan || addingProjects} onstart={showActivity} />
    {:else if !imports.scan.projects.length && !partial && !imports.threadsError && !imports.library.error}
      <EmptyState
        title="No items found"
        description="Choose another worker or scan again after you add threads or settings."
      />
    {/if}
  {/if}
{/snippet}

{#snippet activity()}
  <SettingsGroup title="Import activity">
    {#if runs.error}
      <Alert class="mx-4 mt-3" tone="error">
        {runs.error}
        {#snippet actions()}<Button size="sm" onclick={() => void runs.load(true)}>Refresh imports</Button>{/snippet}
      </Alert>
    {/if}
    <ul role="list" class="divide-y divide-zinc-950/5 dark:divide-white/5">
      {#each runs.runs as run (run.id)}
        <ImportRunRow {run} {runs} />
      {/each}
    </ul>
  </SettingsGroup>
{/snippet}
