<script lang="ts">
  import { create } from "@bufbuild/protobuf";
  import { ui } from "@canopy/contracts";
  import { advisorCopy, type AdvisorScope } from "@canopy/ui/advisor";
  import AdvisorProjectsPicker from "#lib/features/models/AdvisorProjectsPicker.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Select from "#lib/shared/ui/Select.svelte";
  import PreferenceRow from "./PreferenceRow.svelte";

  /**
   * Where your advisor applies (Settings → Threads only): all projects, including threads outside one and projects
   * added later, or the selected ones. A project's own advisor takes precedence; existing threads keep theirs.
   */
  let {
    value,
    onchange,
  }: {
    value: ui.AdvisorProjects | undefined;
    /** Undefined = all projects. */
    onchange: (next: ui.AdvisorProjects | undefined) => void;
  } = $props();

  const overview = useOverview();

  // Projects as the sidebar groups them; threads outside a project are "No project".
  const projects = $derived(
    overview.projectChoices.filter(
      (p) => p.kind !== "scratch" && (!p.archivedAt || p.projectIds.some((id) => value?.projectIds.includes(id))),
    ),
  );

  const save = (scope: AdvisorScope) =>
    onchange(create(ui.AdvisorProjectsSchema, { projectIds: [...scope.projectIds], noProject: scope.noProject }));
</script>

<PreferenceRow
  title={advisorCopy.scopeRowTitle}
  resetLabel="Reset advisor projects to all projects"
  description={advisorCopy.scopeHint}
  changed={value !== undefined}
  onreset={() => onchange(undefined)}
>
  {#if value && !value.projectIds.length && !value.noProject}
    <p class="mt-1 text-sm/5 text-pretty text-zinc-500 dark:text-zinc-400">{advisorCopy.scopeEmpty}</p>
  {/if}
  {#snippet control()}
    <!-- The picker appears under the scope selector, so the selector keeps its place at the row's edge. -->
    <div class="grid max-w-full justify-items-start gap-2 sm:justify-items-end">
      <Select
        name="advisorProjects"
        aria-label={advisorCopy.scopeTitle}
        value={value ? "selected" : "all"}
        onchange={(next) => onchange(next === "all" ? undefined : (value ?? create(ui.AdvisorProjectsSchema)))}
        class="w-56 sm:w-48"
        options={[
          { value: "all", label: advisorCopy.scopeAll },
          { value: "selected", label: advisorCopy.scopeSelected },
        ]}
      />
      {#if value}<AdvisorProjectsPicker {projects} {value} onchange={save} />{/if}
    </div>
  {/snippet}
</PreferenceRow>
