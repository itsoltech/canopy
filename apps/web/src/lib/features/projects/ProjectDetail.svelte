<script lang="ts">
  import FinishPolicy from "#lib/features/bot-rooms/FinishPolicy.svelte";
  import SettingsTopics from "#lib/features/settings/SettingsTopics.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { useSettingsRoute } from "#lib/features/settings/settings-route.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import SettingsHeading from "#lib/features/settings/SettingsHeading.svelte";
  import ThreadDefaultsFields from "#lib/features/settings/ThreadDefaultsFields.svelte";
  import AdvisorDefaultsFields from "#lib/features/settings/AdvisorDefaultsFields.svelte";
  import { advisorCopy } from "@canopy/ui/advisor";
  import ProjectWorkers from "#lib/features/workspaces/ProjectWorkers.svelte";
  import ProjectWorktreeDefaults from "#lib/features/worktrees/ProjectWorktreeDefaults.svelte";
  import AutoArchiveSettings from "#lib/features/settings/AutoArchiveSettings.svelte";
  import GitHubThreadNotifications from "#lib/features/settings/GitHubThreadNotifications.svelte";
  import ThreadSuggestionSettings from "#lib/features/settings/ThreadSuggestionSettings.svelte";
  import ConfigNotices from "#lib/features/computers/ConfigNotices.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import PluginPoint from "#lib/features/plugins/host/PluginPoint.svelte";
  import ProjectAvatar from "#lib/shared/ui/ProjectAvatar.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";
  import ProjectColor from "#lib/features/projects/ProjectColor.svelte";
  import ProjectImageSetting from "#lib/features/projects/ProjectImageSetting.svelte";
  import ProjectArchive from "#lib/features/projects/ProjectArchive.svelte";
  import ProjectSecrets from "#lib/features/projects/secrets/ProjectSecrets.svelte";
  import ProjectAgentRoles from "#lib/features/agent-roles/ProjectAgentRoles.svelte";
  import AgentRolesSetting from "#lib/features/agent-roles/AgentRolesSetting.svelte";
  import { agentRolesEnabled } from "#lib/features/agent-roles/enabled.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";

  /**
   * A project's page in the Projects view: its workspaces, thread defaults, agent roles, logins and secrets, and
   * details. Shared fields open on this computer; workspace paths stay at their worker's home. `#workspaces`,
   * `#roles` and `#secrets` (links from before topics) open those topics.
   */
  const route = useSettingsRoute<{ readonly action?: string; readonly error?: string } | null | undefined>();
  const overview = useOverview();
  const settings = useSettings();
  const capabilities = useGatewayCapabilities();

  /** Hashes of older links, by the topic they open. */
  const topicAliases = new Map([
    ["#workspaces", "workspaces"],
    ["#roles", "roles"],
    ["#secrets", "secrets"],
  ]);

  const projectId = $derived(route.params.projectId ?? "");
  const project = $derived(overview.project(projectId));
  let workspaceSection = $state<HTMLElement>();

  $effect(() => {
    if (route.url.hash !== "#workspaces" || !workspaceSection) return;
    const target = workspaceSection;

    const frame = requestAnimationFrame(() => {
      target.scrollIntoView({ block: "start" });
      target.focus({ preventScroll: true });
    });

    return () => cancelAnimationFrame(frame);
  });

  // Main threads that archive with the project (side threads go with their parent).
  const threads = $derived(
    [...overview.threads.values()].filter(
      (t) => t.projectId === projectId && !t.parentThreadId && t.status !== "archived" && !t.deletedAt,
    ).length,
  );
</script>

<SettingsHeading title={project?.name ?? "Project"}>
  {#snippet leading()}
    <PluginPoint target="projects.headerMark" model={{ title: project?.name ?? "Project" }} instance={projectId}>
      <ProjectAvatar
        name={project?.name ?? "?"}
        color={project?.color}
        imageBase64={project?.imageBase64}
        class="size-8 rounded-md text-xs/none"
      />
    </PluginPoint>
  {/snippet}
  {#snippet actions()}
    <!-- Projects work without the Threads module; starting a thread needs it. -->
    {#if project && project.workspaces.length > 0 && settings.moduleEnabled("threads")}
      <ButtonLink href="/threads/new?project={encodeURIComponent(project.id)}" variant="primary" icon="pencil-square"
        >New thread</ButtonLink
      >
    {/if}
  {/snippet}
</SettingsHeading>

{#if project}
  <ConfigNotices
    match={(n) => ["project", "project_settings", "worktree_policy"].includes(n.kind) && n.localId === project.id}
    named={false}
    onchange={() => void settings.reload()}
  />

  <SettingsTopics
    label="Project settings"
    defaultTopic={topicAliases.get(route.url.hash)}
    topics={[
      { id: "workspaces", label: "Workspaces", content: workspaces },
      { id: "threads", label: "Threads", content: threadSettings },
      {
        id: "roles",
        label: "Agent roles",
        content: roles,
        hidden: project.kind !== "project" || capabilities?.supportsMethod("GetProjectAgentRoles") === false,
      },
      {
        id: "secrets",
        label: "Logins and secrets",
        content: secrets,
        // Project secrets stay on the gateway that owns the project; a linked computer's project is managed there.
        hidden: !!project.nodeId || capabilities?.supportsMethod("ListProjectSecrets") === false,
      },
      {
        id: "details",
        label: "Project details",
        content: details,
        hidden: !!project.nodeId || project.kind !== "project",
      },
    ]}
  />

  {#snippet workspaces()}
    <div id="workspaces" bind:this={workspaceSection} tabindex="-1" class="scroll-mt-4 outline-none">
      <SettingsGroup
        title="Workspaces"
        description="A new thread runs in one of these directories on the project's workers."
      >
        <ProjectWorkers {project} error={route.form?.action === "workspace" ? route.form.error : undefined} />
      </SettingsGroup>
    </div>

    {#if !project.nodeId}
      {#key project.id}<ProjectWorktreeDefaults projectId={project.id} />{/key}
    {/if}
  {/snippet}
  {#snippet threadSettings()}
    <SettingsGroup title="Thread defaults" description="These override your defaults from Settings → Threads.">
      <ThreadDefaultsFields
        value={settings.projectDefaults(project.id)}
        workspaces={[{ project, workspaces: project.workspaces }]}
        inherited={settings.threadDefaults}
        onchange={(next) => settings.updateProjectDefaults(project.id, next)}
      />
    </SettingsGroup>
    <SettingsGroup title={advisorCopy.label} description={advisorCopy.projectGroupHint}>
      <AdvisorDefaultsFields
        value={settings.projectDefaults(project.id)}
        inherited={settings.threadDefaults}
        placement={{ id: project.id, kind: project.kind }}
        onchange={(next) => settings.updateProjectDefaults(project.id, next)}
      />
    </SettingsGroup>

    {#if !project.nodeId && project.kind === "project" && capabilities?.supportsMethod("GetBotFinishPolicy") !== false}
      <SettingsGroup title="Finish check"
        >{#key project.id}<FinishPolicy kind="project" id={project.id} class="p-4" />{/key}</SettingsGroup
      >
    {/if}
    <AutoArchiveSettings projectId={project.id} />
    <GitHubThreadNotifications projectId={project.id} />
    {#if !project.nodeId && project.kind === "project" && capabilities?.supportsMethod("GetNewThreadSuggestion") !== false}
      {#key project.id}<ThreadSuggestionSettings projectId={project.id} />{/key}
    {/if}
  {/snippet}
  {#snippet roles()}
    <SettingsGroup>
      {#if capabilities?.supportsMethod("DeleteProjectAgentRole") === false}
        <SettingsRow
          title="Project roles unavailable"
          description="Update Canopy on your gateway to manage project roles."
        />
      {:else if project.nodeId}
        <!-- A linked computer's own project: its settings and roles are managed on that computer. -->
        <SettingsRow
          title="Agent roles"
          description="This project belongs to another computer. Manage its agent roles in Canopy on that computer."
        />
      {:else}
        <AgentRolesSetting projectId={project.id} />
      {/if}
    </SettingsGroup>
    {#if capabilities?.methods?.includes("DeleteProjectAgentRole") && !project.nodeId && agentRolesEnabled(settings.threadDefaults, settings.projectDefaults(project.id))}
      {#key project.id}<ProjectAgentRoles {project} />{/key}
    {/if}
  {/snippet}
  {#snippet secrets()}
    {#key project.id}<ProjectSecrets
        projectId={project.id}
        logins={capabilities?.supportsMethod("PutProjectLogin") !== false}
      />{/key}
  {/snippet}
  {#snippet details()}
    <SettingsGroup>
      {#key project.id}<ProjectImageSetting {project} />{/key}
      {#key project.id}<ProjectColor {project} />{/key}
      <ProjectArchive {project} {threads} />
    </SettingsGroup>
  {/snippet}
{/if}
