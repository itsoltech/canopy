<script lang="ts">
  import { onDestroy } from "svelte";
  import { SvelteMap, SvelteSet } from "svelte/reactivity";
  import { ui } from "@canopy/contracts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { requestJson } from "#lib/shared/http.ts";
  import { decode } from "#lib/shared/wire.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import ChoiceControl from "#lib/shared/ui/ChoiceControl.svelte";
  import SearchField from "#lib/shared/ui/SearchField.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import ImportProblem from "./ImportProblem.svelte";
  import { counted } from "./labels.ts";

  let {
    scan,
    busy = $bindable(false),
    disabled,
    onadded,
  }: {
    scan: ui.ScanImportResponse;
    busy?: boolean;
    disabled: boolean;
    onadded: () => Promise<void>;
  } = $props();

  const overview = useOverview();
  const chosen = new SvelteSet<string>();
  const saved = new SvelteMap<string, string>();
  const errors = new SvelteMap<string, string>();
  let search = $state("");
  let visible = $state(25);
  let live = true;

  onDestroy(() => (live = false));

  const existing = $derived(
    new Set(
      overview.ownProjects.flatMap((p) =>
        p.kind === "scratch" ? [] : p.workspaces.filter((w) => w.workerId === scan.workerId).map((w) => w.rootPath),
      ),
    ),
  );

  const added = (path: string) => existing.has(path) || saved.has(path);
  const query = $derived(search.trim().toLowerCase());

  const matches = $derived(
    scan.projects.filter((p) => !query || (p.name + "\n" + p.directory).toLowerCase().includes(query)),
  );

  const available = $derived(matches.filter((p) => p.available && !added(p.directory)));
  const checked = $derived(available.filter((p) => chosen.has(p.directory)).length);
  const targets = $derived(scan.projects.filter((p) => p.available && chosen.has(p.directory) && !added(p.directory)));
  const failures = $derived([...errors].filter(([path]) => !added(path)));

  async function add() {
    if (busy || disabled || !targets.length) return;
    busy = true;
    const batch = targets;
    let changed = false;

    try {
      for (const project of batch) {
        if (!live) break;

        if (added(project.directory)) continue;
        errors.delete(project.directory);

        try {
          const result = decode(
            ui.AddProjectResponseSchema,
            await requestJson("POST", "/api/projects", {
              workerId: scan.workerId,
              directoryPath: project.directory,
              displayName: project.name,
            }),
          );

          saved.set(
            project.directory,
            result.attached && result.project ? `Added to “${result.project.name}”` : "Added",
          );
          chosen.delete(project.directory);
          changed = true;
        } catch (error) {
          errors.set(
            project.directory,
            error instanceof Error ? error.message : "The worker could not add this directory.",
          );
        }
      }

      if (live && changed) await onadded();
    } finally {
      busy = false;
    }
  }

  function toggleMatches(on: boolean) {
    for (const p of available) {
      if (on) chosen.add(p.directory);
      else chosen.delete(p.directory);
    }
  }
</script>

<SettingsGroup title="T3 Code projects" description="Add projects to this worker, including projects with no threads.">
  <div class="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
    <label class="flex items-center gap-2 text-base/6 sm:text-sm/6">
      <ChoiceControl
        name="t3-projects-all"
        checked={!!checked && checked === available.length}
        indeterminate={checked > 0 && checked < available.length}
        disabled={disabled || busy || !available.length}
        onchange={(e) => toggleMatches(e.currentTarget.checked)}
      />
      {query ? "Select matches" : "Select all"}
    </label>
    <div class="flex items-center gap-3">
      <span role="status" class="text-sm text-muted tabular-nums sm:text-xs">{targets.length} selected</span>
      <Button size="sm" disabled={disabled || !targets.length || busy} loading={busy} onclick={add}
        >Add selected projects</Button
      >
    </div>
  </div>
  {#if scan.projects.length > 25}
    <div class="px-4 py-2">
      <SearchField label="Search T3 projects" placeholder="Search T3 projects" bind:value={search} />
    </div>
  {/if}
  {#if failures.length}
    <ImportProblem
      class="m-3"
      message="Some projects could not be added. Check the details and retry."
      detail={failures.map(([path, message]) => `${path}: ${message}`).join("\n")}
    />
  {/if}
  <ul class="divide-y divide-divider" aria-label="T3 Code projects">
    {#each matches.slice(0, visible) as project (project.directory)}
      {@const exists = added(project.directory)}
      <li>
        <label class="flex items-start gap-3 px-4 py-2.5 text-base/6 sm:text-sm/6">
          <ChoiceControl
            name="t3-project"
            aria-label={`Add ${project.name}`}
            checked={!exists && chosen.has(project.directory)}
            disabled={disabled || busy || !project.available || exists}
            class="mt-1"
            onchange={(e) =>
              e.currentTarget.checked ? chosen.add(project.directory) : chosen.delete(project.directory)}
          />
          <span class="grid min-w-0 flex-1">
            <TruncatedText text={project.name} class="font-medium" />
            <TruncatedText text={project.directory} class="font-mono text-sm text-muted sm:text-xs" />
            {#if !project.available && !exists}<span class="text-sm text-muted sm:text-xs"
                >Directory unavailable on this worker</span
              >{/if}
          </span>
          {#if exists || errors.has(project.directory)}
            <TruncatedText
              class="max-w-[40%] text-sm text-muted sm:text-xs"
              text={exists ? (saved.get(project.directory) ?? "Already added") : "Could not add"}
            />
          {/if}
        </label>
      </li>
    {:else}
      <li class="px-4 py-2 text-sm text-muted">No projects match your search.</li>
    {/each}
  </ul>
  {#if matches.length > visible}
    <div class="px-4 py-2">
      <Button size="sm" onclick={() => (visible += 25)}
        >Show more ({counted(matches.length - visible, "project")})</Button
      >
    </div>
  {/if}
</SettingsGroup>
