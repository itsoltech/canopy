<script lang="ts">
  import type { bots } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { plural } from "@canopy/domain/humanize";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Popover from "#lib/shared/ui/Popover.svelte";
  import SearchField from "#lib/shared/ui/SearchField.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import { rise } from "#lib/shared/ui/motion.ts";
  import { botProjectOptions } from "@canopy/domain/bot-project-scope";

  let {
    nodeId,
    initial,
    value = $bindable(),
    disabled = false,
    class: className,
  }: {
    nodeId: string;
    initial: bots.BotProjectScope | undefined;
    value?: bots.BotProjectScope;
    disabled?: boolean;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();

  const options = [
    { value: "all", label: "All projects" },
    { value: "selected", label: "Selected projects" },
  ];

  const projects = $derived(botProjectOptions(overview.projects, [...overview.computers.values()], nodeId));
  const available = $derived(new Set(projects.map((project) => project.value)));

  const unavailable = $derived(
    [...new Set([...(initial?.projectIds ?? []), ...(value?.projectIds ?? [])])].filter((id) => !available.has(id)),
  );

  const selected = $derived(new Set(value?.projectIds));
  const unavailableSelected = $derived(unavailable.filter((id) => selected.has(id)).length);
  const unavailableLabel = $derived(`Keep ${plural(unavailable.length, "unavailable project")}`);
  let query = $state("");
  const words = $derived(query.trim().toLowerCase());

  const shown = $derived(
    projects.filter((project) => `${project.label} ${project.description}`.toLowerCase().includes(words)),
  );

  const showUnavailable = $derived(unavailable.length > 0 && unavailableLabel.toLowerCase().includes(words));

  function check(ids: readonly string[], checked: boolean) {
    if (!value) return;
    const next = new Set(selected);

    for (const id of ids) {
      if (checked) next.add(id);
      else next.delete(id);
    }

    value = { ...value, projectIds: [...next] };
  }
</script>

<div class={["grid min-w-0 gap-2", className]}>
  {#if value?.allProjects !== undefined}
    <Field label="Project access" description="Choose which projects this bot can use.">
      <Select
        value={value.allProjects ? "all" : "selected"}
        {disabled}
        {options}
        onchange={(mode) => {
          if (value) value = { ...value, allProjects: mode === "all" };
        }}
      />
    </Field>
    {#if !value.allProjects}
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2" in:rise>
        <Popover
          label="Choose projects"
          sheet
          placement="bottom-start"
          class="w-80 max-w-[calc(100vw-1rem)] p-2"
          onclose={() => (query = "")}
        >
          {#snippet trigger(props)}
            <Button {...props} disabled={disabled || (!projects.length && !unavailable.length)}>
              Choose projects
              <Icon name="chevron-up-down" tone="muted" />
            </Button>
          {/snippet}
          <SearchField
            name="bot-project-search"
            label="Find a project"
            placeholder="Find a project"
            bind:value={query}
            data-autofocus
            onkeydown={(event) => {
              if (event.key === "Enter" && !event.isComposing) event.preventDefault();
            }}
          />
          <div class="mt-1 flex max-h-64 flex-col overflow-y-auto px-1" role="group" aria-label="Projects">
            {#each shown as project (project.value)}
              <Checkbox
                name="bot-project"
                value={project.value}
                label={project.label}
                description={project.description}
                {disabled}
                bind:checked={() => selected.has(project.value), (checked) => check([project.value], checked)}
                class="min-h-9 py-1 pointer-coarse:min-h-12"
              />
            {/each}
            {#if showUnavailable}
              <Checkbox
                name="bot-project-unavailable"
                label={unavailableLabel}
                {disabled}
                bind:checked={
                  () => unavailableSelected === unavailable.length, (checked) => check(unavailable, checked)
                }
                indeterminate={unavailableSelected > 0 && unavailableSelected < unavailable.length}
                class="min-h-9 py-1 pointer-coarse:min-h-12"
              />
            {/if}
            {#if !shown.length && !showUnavailable}<p class="py-2 text-sm/5 text-muted">No projects found</p>{/if}
          </div>
        </Popover>
        <p class="text-sm/5 text-muted" role="status">
          {selected.size ? `${plural(selected.size, "project")} selected` : "No project access"}
        </p>
      </div>
      {#if nodeId}
        <p class="text-sm/5 text-muted">From here, you can select projects on the bot’s computer.</p>
      {/if}
    {/if}
  {:else}
    <div class="grid gap-1">
      <p class="text-base/6 font-medium sm:text-sm/6">Project access</p>
      <p class="text-sm/5 text-muted">Update Canopy on the bot’s computer to change project access.</p>
    </div>
  {/if}
</div>
