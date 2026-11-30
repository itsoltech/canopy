<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { projectRoleModelOptions, rolePresetSummary } from "./role-models.ts";
  import { useModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";
  import Skeleton from "#lib/shared/ui/Skeleton.svelte";
  import AgentRoleDialog from "./AgentRoleDialog.svelte";
  import AgentRoleImportDialog from "./AgentRoleImportDialog.svelte";
  import { useAgentRoles } from "./role-catalog.svelte.ts";
  import { readAgentRole } from "./api.ts";
  import { roleName, roleUse } from "./roles.ts";

  let { project }: { project: ui.Project } = $props();

  const overview = useOverview();
  const models = useModelCatalog();
  let opening = $state("");
  let openError = $state("");
  let editor = $state<ReturnType<typeof AgentRoleDialog>>();
  let importer = $state<ReturnType<typeof AgentRoleImportDialog>>();

  const scope = $derived({ projectId: project.id });
  const catalog = useAgentRoles(() => scope);
  const roles = $derived(catalog.state.roles.toSorted((a, b) => roleName(a).localeCompare(roleName(b))));

  const options = $derived(
    projectRoleModelOptions(project, overview.ownWorkers, models.workers, overview.threads.values()),
  );

  async function edit(role: ui.ProjectAgentRole) {
    opening = role.slug;
    openError = "";

    try {
      const full = await readAgentRole(project.id, role.slug);

      if (full) editor?.show(full);
      else {
        openError = `“${roleName(role)}” is no longer in this project. Choose another role.`;
        await catalog.reload();
      }
    } catch {
      openError = `Could not open “${roleName(role)}”. Try opening it again.`;
    } finally {
      opening = "";
    }
  }
</script>

<SettingsGroup title="Roles" description="These roles are available on every worker in this project.">
  {#snippet actions()}
    <Button size="sm" disabled={!catalog.state.loaded || Boolean(opening)} onclick={() => importer?.show()}
      >Import roles</Button
    >
    <Button size="sm" icon="plus" disabled={!catalog.state.loaded || Boolean(opening)} onclick={() => editor?.show()}
      >Add role</Button
    >
  {/snippet}
  {#if catalog.state.error}
    <div class="p-4">
      <Alert tone="error" title="Could not load roles">
        {catalog.state.error}
        {#snippet actions()}<Button size="sm" loading={catalog.state.loading} onclick={() => void catalog.reload()}
            >Retry</Button
          >{/snippet}
      </Alert>
    </div>
  {:else if !catalog.state.loaded}
    <div class="p-4" role="status" aria-label="Loading roles"><Skeleton class="h-10 w-full" /></div>
  {:else}
    {#if openError}<div class="p-4"><Alert tone="error">{openError}</Alert></div>{/if}
    {#if catalog.state.issues.length}
      <div class="p-4">
        <Alert tone="warning" title="Some roles need attention">
          <ul class="grid gap-1">
            {#each catalog.state.issues as issue, i (i)}
              <li>
                {#if issue.path || issue.slug}<p class="font-mono">{issue.path || issue.slug}</p>{/if}
                <p>{issue.message}</p>
              </li>
            {/each}
          </ul>
          {#snippet actions()}
            <Button size="sm" loading={catalog.state.loading} onclick={() => void catalog.reload()}>Refresh</Button>
          {/snippet}
        </Alert>
      </div>
    {/if}
    {#each roles as role (role.slug)}
      <SettingsRow title={roleName(role)} description={role.description}>
        {#snippet children()}
          <p class="text-sm/5 wrap-anywhere text-zinc-500 dark:text-zinc-400">
            <span class="font-mono">@{role.slug}</span> · {roleUse(role)} · {rolePresetSummary(role, options)}
          </p>
          {#if role.launchError}<p class="text-sm/5 text-amber-700 dark:text-amber-400">{role.launchError}</p>{/if}
        {/snippet}
        {#snippet control()}
          <Button
            size="sm"
            aria-label="Edit {roleName(role)}"
            disabled={Boolean(opening)}
            loading={opening === role.slug}
            onclick={() => void edit(role)}>Edit</Button
          >
        {/snippet}
      </SettingsRow>
    {:else}
      {#if !catalog.state.issues.length}<SettingsRow
          title="No roles yet"
          description="Create a role, for example a code reviewer, or import agent definitions from a plugin."
        />{/if}
    {/each}
  {/if}
</SettingsGroup>

<AgentRoleDialog
  bind:this={editor}
  projectId={project.id}
  {options}
  taken={roles.map((role) => role.slug)}
  onchange={() => void catalog.reload()}
/>
<AgentRoleImportDialog bind:this={importer} projectId={project.id} onimported={() => void catalog.reload()} />
