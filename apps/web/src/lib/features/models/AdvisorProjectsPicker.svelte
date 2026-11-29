<script lang="ts">
  import { advisorCopy, scopeIncludes, toggleScope, unknownScopeIds, type AdvisorScope } from "@canopy/ui/advisor";
  import type { ProjectChoice } from "@canopy/domain/projects";
  import { formatCount } from "#lib/shared/format.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Popover from "#lib/shared/ui/Popover.svelte";
  import SearchField from "#lib/shared/ui/SearchField.svelte";

  /**
   * The projects the personal advisor applies to: "No project" (scratch threads), then each project as the sidebar
   * groups it across linked computers. Checking one stores every real project ID it stands for. IDs no listed project
   * stands for stay until unchecked.
   */
  let {
    projects,
    value,
    disabled = false,
    onchange,
  }: {
    projects: readonly ProjectChoice[];
    value: AdvisorScope;
    disabled?: boolean;
    onchange: (next: AdvisorScope) => void;
  } = $props();

  let query = $state("");
  const rowClass = "min-h-7 items-center py-1 pointer-coarse:min-h-11";
  const words = $derived(query.trim().toLowerCase());
  const matches = (name: string) => name.toLowerCase().includes(words);
  const unknown = $derived(unknownScopeIds(value, projects));
  const listed = $derived(projects.filter((p) => matches([p.name, ...p.aliases].join(" "))));
  const count = $derived(projects.filter((p) => scopeIncludes(value, p)).length + unknown.length + +value.noProject);
  const label = $derived(count ? `${formatCount(count)} selected` : advisorCopy.scopeChoose);
</script>

<Popover
  label={advisorCopy.scopeTitle}
  sheet
  placement="bottom-end"
  class="w-72 max-w-[calc(100vw-1rem)] p-2"
  onclose={() => (query = "")}
>
  {#snippet trigger(props)}
    <Button {...props} {disabled} aria-label="{advisorCopy.scopeTitle} · {label}">
      {label}
      <Icon name="chevron-up-down" tone="muted" />
    </Button>
  {/snippet}
  <SearchField
    name="advisor-project-search"
    label={advisorCopy.scopeSearch}
    placeholder={advisorCopy.scopeSearch}
    bind:value={query}
    data-autofocus
  />
  <div class="mt-1 flex max-h-64 flex-col overflow-y-auto px-1" role="group" aria-label={advisorCopy.scopeTitle}>
    {#if matches(advisorCopy.scopeNone)}
      <Checkbox
        name="advisor-no-project"
        label={advisorCopy.scopeNone}
        description="Threads started outside a project"
        {disabled}
        bind:checked={() => value.noProject, (noProject) => onchange({ ...value, noProject })}
        class={rowClass}
      />
    {/if}
    {#each listed as project (project.id)}
      <Checkbox
        name="advisor-project"
        value={project.id}
        label={project.name}
        {disabled}
        bind:checked={() => scopeIncludes(value, project), (checked) => onchange(toggleScope(value, project, checked))}
        class={rowClass}
      />
    {/each}
    {#each unknown as id (id)}
      <Checkbox
        name="advisor-project-unavailable"
        value={id}
        label={advisorCopy.scopeUnavailable}
        {disabled}
        bind:checked={
          () => true, () => onchange({ ...value, projectIds: value.projectIds.filter((other) => other !== id) })
        }
        class={rowClass}
      />
    {/each}
    {#if !listed.length && !matches(advisorCopy.scopeNone)}
      <p class="py-2 text-sm/5 text-muted">No projects found</p>
    {/if}
  </div>
</Popover>
