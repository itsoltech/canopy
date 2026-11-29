<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { effortDisplayName } from "@canopy/domain/model-name";
  import { modelOptions } from "#lib/features/models/catalog.ts";
  import { useModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import WorkerPicker from "#lib/features/projects/WorkerPicker.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";
  import Skeleton from "#lib/shared/ui/Skeleton.svelte";
  import AgentRoleDialog from "./AgentRoleDialog.svelte";
  import AgentRoleImportDialog from "./AgentRoleImportDialog.svelte";
  import { useAgentRoles } from "./role-catalog.svelte.ts";
  import { roleAgent, roleAgentSummary, roleName, roleUse } from "./roles.ts";

  /**
   * Project settings → Agent roles (docs/ui-api.md, "Role agentów"): the `.agents/agents` roles of one workspace's
   * checkout. Roles are files in the repository, so each workspace (worker and directory) lists its own copy.
   */
  let { project }: { project: ui.Project } = $props();

  const overview = useOverview();
  const models = useModelCatalog();
  let picked = $state<string>();
  let editor = $state<ReturnType<typeof AgentRoleDialog>>();
  let importer = $state<ReturnType<typeof AgentRoleImportDialog>>();

  const online = (workspace: ui.Workspace) => overview.worker(workspace.workerId)?.online ?? false;

  const workspace = $derived(
    project.workspaces.find((w) => w.id === picked) ?? project.workspaces.find(online) ?? project.workspaces[0],
  );

  const worker = $derived(overview.worker(workspace?.workerId ?? ""));
  const scope = $derived(workspace && worker?.online ? { workspaceId: workspace.id } : undefined);
  const catalog = useAgentRoles(() => scope);
  const roles = $derived(catalog.state.roles.toSorted((a, b) => roleName(a).localeCompare(roleName(b))));

  const options = $derived(
    modelOptions({ worker, catalog: models.of(worker?.id ?? ""), threads: overview.threads.values() }),
  );

  const detailOf = (role: ui.ProjectAgentRole) =>
    [roleUse(role), roleAgentSummary(role, roleAgent(role, options), effortDisplayName)].join(" · ");
</script>

<SettingsGroup
  title="Roles"
  description="Markdown files in the project’s .agents/agents directory that threads and subagents can use."
>
  {#snippet actions()}
    <Button size="sm" disabled={!catalog.state.loaded} onclick={() => importer?.show()}>Import roles</Button>
    <Button size="sm" icon="plus" disabled={!catalog.state.loaded} onclick={() => editor?.show()}>Add role</Button>
  {/snippet}
  {#if project.workspaces.length > 1}
    <SettingsRow title="Workspace" description="Each workspace has its own copy of the role files.">
      {#snippet control()}
        <WorkerPicker {project} value={workspace?.id} onselect={(next) => (picked = next.id)} class="max-w-64" />
      {/snippet}
    </SettingsRow>
  {/if}
  {#if !workspace}
    <SettingsRow title="No workspace yet" description="Add the project to a worker to manage its roles." />
  {:else if !worker?.online}
    <SettingsRow
      title="{worker?.name ?? 'The worker'} is offline"
      description="Canopy reads roles from the workspace on this worker. Start the worker or choose another workspace."
    />
  {:else if catalog.state.error}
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
    {#each catalog.state.issues as issue (`${issue.path}:${issue.message}`)}
      <div class="p-4 pb-0">
        <Alert tone="warning" title="Could not read {issue.path || issue.slug}">{issue.message}</Alert>
      </div>
    {/each}
    {#each roles as role (role.slug)}
      <SettingsRow title={roleName(role)} description={role.description}>
        {#snippet children()}
          <p class="truncate text-sm/5 text-zinc-500 dark:text-zinc-400">
            <span class="font-mono">{role.path || role.slug}</span> · {detailOf(role)}
          </p>
          {#if role.launchError}<p class="text-sm/5 text-amber-700 dark:text-amber-400">{role.launchError}</p>{/if}
        {/snippet}
        {#snippet control()}
          <Button size="sm" aria-label="Edit {roleName(role)}" onclick={() => editor?.show(role)}>Edit</Button>
        {/snippet}
      </SettingsRow>
    {:else}
      <SettingsRow
        title="No roles yet"
        description="Create a role, for example a code reviewer, or import agent definitions from a plugin."
      />
    {/each}
  {/if}
</SettingsGroup>

{#if scope && worker}
  <AgentRoleDialog
    bind:this={editor}
    {scope}
    workerId={worker.id}
    taken={roles.map((role) => role.slug)}
    onsaved={() => void catalog.reload()}
  />
  <AgentRoleImportDialog bind:this={importer} {scope} onimported={() => void catalog.reload()} />
{/if}
