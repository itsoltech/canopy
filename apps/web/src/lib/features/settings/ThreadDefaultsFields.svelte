<script lang="ts">
  import { advisorCopy } from "@canopy/ui/advisor";
  import { supportsThreadPermission } from "@canopy/domain/harnesses";
  import { create } from "@bufbuild/protobuf";
  import { PermissionMode, Provider, ui } from "@canopy/contracts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import {
    availablePermissionMode,
    permissionDescription,
    permissionKey,
    permissionLabel,
    permissionModes,
    providerLabel,
  } from "#lib/features/threads/labels.ts";
  import FullAccessConfirm from "#lib/features/threads/components/FullAccessConfirm.svelte";
  import {
    isProviderKey,
    instanceLabel,
    instancesFor,
    providerKeyOf,
    providerKeys,
  } from "#lib/features/threads/providers.ts";
  import ModelIdField from "#lib/features/models/ModelIdField.svelte";
  import AdvisorPicker from "#lib/features/models/AdvisorPicker.svelte";
  import { advisorOn, mergedAdvisorOptions } from "#lib/features/models/advisor.ts";
  import { modelOptions } from "#lib/features/models/catalog.ts";
  import { useModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import { userAdvisorForProject } from "@canopy/domain/new-thread-choices";
  import AdvisorScopeRow from "./AdvisorScopeRow.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import PreferenceRow from "./PreferenceRow.svelte";
  import { effectiveDefaults, modelFor, withModel } from "./thread-defaults.ts";
  import { workerRecords } from "#lib/features/workers/worker-records.svelte.ts";

  /**
   * Rows of thread defaults (workspace, agent, profile, model, advisor, permissions) for Settings → Threads and a
   * project's settings. With `inherited` (the user's defaults) every field can stay "Use my default";
   * the agent's profile and model follow the agent, so they are set only together with it.
   */
  let {
    value,
    workspaces,
    inherited,
    placement,
    onchange,
  }: {
    value: ui.ThreadDefaults;
    /** Workspaces to choose from, grouped by project. */
    workspaces: readonly { project: ui.Project; workspaces: readonly ui.Workspace[] }[];
    inherited?: ui.ThreadDefaults | undefined;
    /** The project these defaults belong to: your advisor applies there only within its project scope. */
    placement?: { id: string; kind: string } | undefined;
    onchange: (next: ui.ThreadDefaults) => void;
  } = $props();

  const overview = useOverview();
  const records = workerRecords(overview);
  const models = useModelCatalog();

  // Advisors any worker offers (the thread's worker decides when it starts).
  const advisorChoices = $derived(
    mergedAdvisorOptions(
      overview.ownWorkers.map((worker) =>
        modelOptions({ worker, catalog: models.of(worker.id), threads: overview.threads.values() }),
      ),
    ),
  );

  let confirming = $state<() => void>();
  const provider = $derived(providerKeyOf(value.provider));
  const useLastAgent = $derived(value.useLastAgent ?? (!inherited && !provider));
  const agentValue = $derived(useLastAgent ? "last" : (provider ?? (value.useLastAgent === false ? "any" : "")));
  const defaults = $derived(effectiveDefaults(inherited ?? value, inherited && value));
  const permissionProvider = $derived(defaults.useLastAgent ? undefined : defaults.provider);

  const allowedMode = (mode: PermissionMode) =>
    availablePermissionMode(permissionKey(mode), undefined, permissionProvider);

  // Profiles any worker offers for the provider (the thread's worker decides when it starts).
  const profiles = $derived(
    provider
      ? [
          ...new Map(
            overview.ownWorkers.flatMap((w) =>
              instancesFor(w, provider).map(
                (p) => [p.id, { value: p.id, label: provider === "ACP" ? instanceLabel(p) : p.id }] as const,
              ),
            ),
          ).values(),
        ]
      : [],
  );

  const inheritedAgent = $derived(
    inherited && (inherited.useLastAgent ?? inherited.provider === Provider.UNSPECIFIED)
      ? "last used"
      : inherited && inherited.provider !== Provider.UNSPECIFIED
        ? providerLabel(inherited.provider)
        : "any available",
  );

  const set = (change: Partial<Omit<ui.ThreadDefaults, "$typeName">>) =>
    onchange(create(ui.ThreadDefaultsSchema, { ...value, ...change }));

  const workspaceOptions = $derived(
    workspaces.flatMap((group) =>
      records
        .options(
          overview.workers.filter((worker) =>
            group.workspaces.some((ws) => !ws.id.includes("~") && ws.workerId === worker.id),
          ),
        )
        .flatMap((option) =>
          group.workspaces
            .filter((ws) => !ws.id.includes("~") && ws.workerId === option.value)
            .map((ws) => ({ ...option, value: ws.id, group: inherited ? undefined : group.project.name })),
        ),
    ),
  );
</script>

<PreferenceRow
  title={inherited ? "Worker" : "Project and worker"}
  changed={!!value.workspaceId}
  onreset={() => set({ workspaceId: "" })}
  description={inherited
    ? "Where new threads of this project start."
    : "Where new threads start, unless you start them from a project."}
>
  {#snippet control()}
    <Select
      name="workspaceId"
      aria-label={inherited ? "Default worker" : "Default project and worker"}
      value={value.workspaceId}
      onchange={(workspaceId) => set({ workspaceId })}
      class="w-56 sm:w-64"
      options={[{ value: "", label: "Last used" }, ...workspaceOptions]}
    />
  {/snippet}
</PreferenceRow>
<PreferenceRow
  title="Agent"
  description="Use the last agent and model settings, or set a default."
  changed={value.provider !== Provider.UNSPECIFIED || value.useLastAgent !== undefined}
  onreset={() => set({ provider: Provider.UNSPECIFIED, providerProfileId: "", useLastAgent: undefined })}
>
  {#snippet control()}
    <Select
      name="provider"
      aria-label="Default agent"
      value={agentValue}
      onchange={(key) => {
        // The profile belongs to the agent; models are kept per agent.
        const provider = isProviderKey(key) ? Provider[key] : Provider.UNSPECIFIED;
        set({
          provider,
          permissionMode: supportsThreadPermission(provider, value.permissionMode)
            ? value.permissionMode
            : PermissionMode.ASK,
          providerProfileId: "",
          useLastAgent: key === "last" ? true : key === "" ? undefined : false,
        });
      }}
      class="w-56 sm:w-48"
      options={[
        ...(inherited ? [{ value: "", label: `Use my default (${inheritedAgent})` }] : []),
        { value: "last", label: "Last used" },
        { value: "any", label: "Any available" },
        ...providerKeys.map((key) => ({ value: key, label: providerLabel(Provider[key]) })),
      ]}
    />
  {/snippet}
</PreferenceRow>
{#if provider && !useLastAgent}
  <PreferenceRow
    title="Profile"
    description="New threads use this profile to reach the provider."
    changed={!!value.providerProfileId}
    onreset={() => set({ providerProfileId: "" })}
  >
    {#snippet control()}
      <Select
        name="profileId"
        aria-label="Default profile"
        value={value.providerProfileId}
        onchange={(providerProfileId) => set({ providerProfileId })}
        class="w-56 sm:w-48"
        options={[{ value: "", label: "First available" }, ...profiles]}
      />
    {/snippet}
  </PreferenceRow>
  <PreferenceRow
    title="Model"
    description="Leave empty to use the profile's default for new threads."
    changed={!!modelFor(value, value.provider)}
    onreset={() => set({ models: withModel(value.models, value.provider, "") })}
  >
    {#snippet control()}
      <ModelIdField
        {provider}
        label="Default {providerLabel(value.provider)} model"
        value={modelFor(value, value.provider)}
        onchange={(model) => set({ models: withModel(value.models, value.provider, model) })}
        class="w-56 sm:w-48"
      />
    {/snippet}
  </PreferenceRow>
{/if}
<PreferenceRow
  title={advisorCopy.label}
  description={advisorCopy.hint}
  changed={inherited ? value.advisor !== undefined : advisorOn(value.advisor)}
  onreset={() => set({ advisor: undefined })}
>
  {#snippet control()}
    <div class="w-56 sm:w-48">
      <AdvisorPicker
        options={advisorChoices}
        value={value.advisor}
        inherited={inherited && userAdvisorForProject(inherited, placement)}
        inheritLabel={inherited ? advisorCopy.inherit : undefined}
        onchange={(advisor) => set({ advisor })}
      />
    </div>
  {/snippet}
</PreferenceRow>
{#if advisorOn(value.advisor)}
  {@const advisor = value.advisor}
  <PreferenceRow
    title={advisorCopy.reviewTitle}
    description={advisorCopy.reviewHint}
    changed={advisor.automaticReview}
    onreset={() => set({ advisor: { ...advisor, automaticReview: false } })}
  >
    {#snippet control()}
      <Switch
        name="advisorAutomaticReview"
        label={advisorCopy.review}
        checked={advisor.automaticReview}
        onchange={(automaticReview) => set({ advisor: { ...advisor, automaticReview } })}
      />
    {/snippet}
  </PreferenceRow>
  {#if !inherited}
    <AdvisorScopeRow value={value.advisorProjects} onchange={(advisorProjects) => set({ advisorProjects })} />
  {/if}
{/if}
<PreferenceRow
  title="Permissions"
  description="New threads use this approval policy unless the project overrides it."
  changed={value.permissionMode !== PermissionMode.UNSPECIFIED &&
    (inherited !== undefined || value.permissionMode !== PermissionMode.ASK)}
  onreset={() => set({ permissionMode: PermissionMode.UNSPECIFIED })}
>
  {#snippet control()}
    <Select
      name="permissionMode"
      aria-label="Default permissions"
      value={value.permissionMode === PermissionMode.UNSPECIFIED
        ? inherited
          ? ""
          : "ASK"
        : allowedMode(value.permissionMode)}
      onchange={(key) => {
        const permissionMode =
          key in PermissionMode ? PermissionMode[key as keyof typeof PermissionMode] : PermissionMode.UNSPECIFIED;

        // Full access as a default is confirmed like any other pick of it.
        if (permissionMode === PermissionMode.FULL_ACCESS) confirming = () => set({ permissionMode });
        else set({ permissionMode });
      }}
      class="w-56 sm:w-48"
      options={[
        ...(inherited
          ? [{ value: "", label: `Use my default (${permissionLabel(allowedMode(inherited.permissionMode))})` }]
          : []),
        ...permissionModes
          .filter(
            (mode) => !permissionProvider || supportsThreadPermission(permissionProvider, PermissionMode[mode.value]),
          )
          .map((mode) => ({
            ...mode,
            description: permissionDescription(mode, undefined, permissionProvider),
          })),
      ]}
    />
  {/snippet}
</PreferenceRow>
<FullAccessConfirm provider={permissionProvider} bind:pending={confirming} />
