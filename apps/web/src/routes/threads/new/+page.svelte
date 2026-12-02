<script lang="ts">
  import { projectNameForTitle, usePageTitle } from "#lib/page-title.svelte.ts";
  import { enhance } from "$app/forms";
  import { onNavigate } from "$app/navigation";
  import { page } from "$app/state";
  import { Provider, PermissionMode, ui } from "@canopy/contracts";
  import { toJsonString } from "@bufbuild/protobuf";
  import { hasComposerContent, newThreadDraftTarget } from "@canopy/domain/composer-drafts";
  import { splitId } from "@canopy/domain/computers";
  import { headLabel } from "@canopy/domain/git-heads";
  import { onMount, untrack } from "svelte";
  import { webDrafts } from "#lib/features/drafts/local.svelte.ts";
  import DraftPersistence from "#lib/features/drafts/DraftPersistence.svelte";
  import DraftActions from "#lib/features/drafts/DraftActions.svelte";
  import PendingDraft from "#lib/features/drafts/PendingDraft.svelte";
  import DraftMoveNotice from "#lib/features/drafts/DraftMoveNotice.svelte";
  import { startingPath, threadCreations } from "#lib/features/threads/thread-creation.svelte.ts";
  import { newThreadComposerFocus } from "#lib/features/threads/new-thread-composer-focus.ts";
  import type { ProjectChoice } from "@canopy/domain/projects";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { awayReason } from "#lib/features/computers/computers.ts";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { effectiveDefaults } from "#lib/features/settings/thread-defaults.ts";
  import { observedCheckoutHead } from "#lib/features/projects/placement.ts";
  import { useNewThreadPlacement } from "#lib/features/projects/new-thread-placement.svelte.ts";
  import ProjectPicker from "#lib/features/projects/ProjectPicker.svelte";
  import WorkerPicker from "#lib/features/projects/WorkerPicker.svelte";
  import ComposerBox from "#lib/features/threads/components/ComposerBox.svelte";
  import NewThreadHeading from "#lib/features/threads/components/NewThreadHeading.svelte";
  import SeasonalThreadBackdrop from "#lib/features/threads/components/SeasonalThreadBackdrop.svelte";
  import { seasonalScene } from "#lib/features/navigation/seasonal-scene.svelte.ts";
  import { useNewThreadSuggestion } from "#lib/features/threads/new-thread-suggestion.svelte.ts";
  import { useQuoteDrafts } from "#lib/features/quotes/quote-drafts.svelte.ts";
  import { FileIntake, provideFileIntake } from "#lib/features/attachments/file-intake.svelte.ts";
  import FileDropOverlay from "#lib/features/attachments/FileDropOverlay.svelte";
  import { limitsOf } from "#lib/features/attachments/draft.svelte.ts";
  import { MentionSources } from "#lib/features/mentions/sources.svelte.ts";
  import { modelOptions, type ModelOption } from "#lib/features/models/catalog.ts";
  import { supportedServiceTier } from "#lib/features/models/service-tier.ts";
  import { newThreadModel } from "#lib/features/models/new-thread-model.ts";
  import { useModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
  import FirstSendNotice from "#lib/features/onboarding/FirstSendNotice.svelte";
  import { setupAgentModels } from "#lib/features/onboarding/setup-agent.ts";
  import ModelControls from "#lib/features/models/ModelControls.svelte";
  import AgentRolePicker from "#lib/features/agent-roles/AgentRolePicker.svelte";
  import { NewThreadRole } from "#lib/features/agent-roles/new-thread-role.svelte.ts";
  import { agentRolesEnabled, hasRoleMentions, ROLE_MENTIONS_OFF } from "#lib/features/agent-roles/enabled.ts";
  import AdvisorPicker from "#lib/features/models/AdvisorPicker.svelte";
  import { advisorPlacement } from "#lib/features/models/advisor.ts";
  import { advisorCopy } from "@canopy/ui/advisor";
  import type { AdvisorConfig } from "@canopy/contracts";
  import PermissionPicker from "#lib/features/threads/components/PermissionPicker.svelte";
  import SandboxProfileMenu from "#lib/features/threads/components/SandboxProfileMenu.svelte";
  import { newThreadSandboxPicker } from "#lib/features/threads/new-thread-sandbox.ts";
  import { sandboxShellUnavailable } from "#lib/features/threads/sandbox-profiles.ts";
  import { availablePermissionMode, fullAutoAvailable, permissionKey } from "#lib/features/threads/labels.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import CenteredContent from "#lib/shared/ui/CenteredContent.svelte";
  import ProjectMark from "#lib/shared/ui/ProjectMark.svelte";
  import Skeleton from "#lib/shared/ui/Skeleton.svelte";
  import HintIcon from "#lib/shared/ui/HintIcon.svelte";
  import RefPicker from "#lib/features/worktrees/RefPicker.svelte";
  import WorkspacePicker from "#lib/features/worktrees/WorkspacePicker.svelte";
  import WorkspaceBranch from "#lib/features/worktrees/WorkspaceBranch.svelte";
  import ImportSuggestion from "#lib/features/imports/ImportSuggestion.svelte";
  import ComposerContextRow from "#lib/features/threads/components/ComposerContextRow.svelte";
  import { WorkspaceDraft } from "#lib/features/worktrees/workspace-draft.svelte.ts";
  import type { PageProps } from "./$types";

  /**
   * New thread: one message box; under it the project and the worker it runs on (two
   * pickers: the worker list has only the workers the project lives on) and permissions; in it the model
   * (Claude or Codex on a profile the chosen worker offers) and reasoning effort. They start from the
   * project's defaults over yours (Settings), then what you used last; what you pick here wins.
   */
  let { form }: PageProps = $props();
  const overview = useOverview();
  const capabilities = useGatewayCapabilities();
  const settings = useSettings();
  const saved = $derived(webDrafts.get(newThreadDraftTarget, () => limitsOf(settings.attachmentLimits)));
  const pending = $derived(new URLSearchParams(saved.pendingForm));
  const pendingRequestId = $derived(pending.get("clientRequestId"));

  const placement = useNewThreadPlacement(
    () => pending,
    () => hasComposerContent(saved.content(), saved.files.files.length) || Object.values(saved.choices).some(Boolean),
  );

  const project = $derived(placement.project);
  const workspace = $derived(placement.workspace);
  const defaults = $derived(placement.defaults);
  const worker = $derived(overview.worker(workspace?.workerId ?? ""));
  const unavailable = $derived(worker?.nodeId ? awayReason(overview.computer(worker.nodeId)) : undefined);
  const suggestionProject = $derived(overview.project(workspace?.homeProjectId || workspace?.projectId || ""));

  const suggestionWorkspaceId = $derived(
    workspace &&
      !splitId(workspace.id).node &&
      suggestionProject?.kind === "project" &&
      !suggestionProject.nodeId &&
      !worker?.nodeId &&
      capabilities?.supportsMethod("GetNewThreadSuggestion") !== false
      ? workspace.id
      : undefined,
  );

  // Checkout, new worktree or a previous one, and the base ref (docs/worktrees.md): when the worker offers worktrees.
  const place = new WorkspaceDraft(() =>
    workspace && project?.kind !== "scratch"
      ? {
          scope: placement.gitScope,
          workspace,
          search: page.url.search,
          ready: Boolean(worker?.online && worker.worktrees && overview.connection === "live" && !unavailable),
          unsupported: Boolean(worker?.online && !worker.worktrees),
          worktreeId: placement.linkedWorktree,
        }
      : undefined,
  );

  const workspaceForm = $derived(place.form);

  const observedBranch = $derived.by(() => {
    if (!workspace || project?.kind === "scratch" || place.hasWorktreeTarget || place.gitRefs?.currentBranch) return "";

    if (place.refs && !place.gitRefs) return "";
    const observed = observedCheckoutHead(workspace, overview.agentChoiceThreads);

    return observed && (!place.refs || observed.detachedCommit) ? headLabel(observed) : "";
  });

  onNavigate(({ from, to, type }) => {
    if (to?.route.id === "/threads/new" && (type === "link" || from?.url.search !== to.url.search)) {
      return () => {
        placement.reset();
        place.reset();
      };
    }
  });

  let branchBusy = $state(false);

  let composer = $state<ComposerBox>();
  let focusOnEntry = false;
  let mounted = $state(false);

  onMount(() => {
    focusOnEntry = !newThreadComposerFocus.fromSidebar;
    mounted = true;
  });

  $effect(() => {
    const editor = composer;

    if (!mounted || !editor || busy || saved.locked) return;

    if (focusOnEntry) {
      focusOnEntry = false;

      if (!newThreadComposerFocus.fromSidebar) untrack(() => editor.focus());
    }

    return untrack(() => newThreadComposerFocus.bind(editor.focus));
  });

  const pickProject = (next: ProjectChoice) => {
    if (!branchBusy && !saved.locked) placement.pickProject(next);
  };

  const pickWorkspace = (next: ui.Workspace) => {
    if (!branchBusy && !saved.locked) placement.pickWorkspace(next);
  };

  // Model options (provider × profile × model) from the worker's catalog. Until you pick one: the defaults'
  // provider, profile and model (the profile's default model when the list lacks it), else the defaults'
  // provider, else the first option (also when your pick is not offered on this workspace's worker).
  const models = useModelCatalog();
  const workerId = $derived(workspace?.workerId ?? "");

  const options = $derived(
    modelOptions({ worker, catalog: models.of(workerId), threads: overview.threads.values(), defaults }),
  );

  $effect(() => {
    const draft = saved;

    if (pendingRequestId && webDrafts.ready) untrack(() => threadCreations.resume(pendingRequestId, draft));
  });

  const picked = $derived(
    options.find(
      (o) =>
        o.model === saved.choices.model &&
        Provider[o.provider] === saved.choices.provider &&
        o.profileId === saved.choices.providerProfileId,
    ),
  );

  function pickModel(option: ModelOption | undefined) {
    if (!option) return;

    if (option.provider === "ACP" && saved.choices.sandboxProfile)
      saved.selectSandboxPermissions(PermissionMode.ASK, undefined);
    saved.choices = {
      ...saved.choices,
      model: option.model,
      provider: Provider[option.provider],
      providerProfileId: option.profileId,
      effort: effort && option.efforts.some((e) => e.id === effort) ? effort : "",
      serviceTier: supportedServiceTier(option, serviceTier),
    };
  }

  const setupOptions = $derived(
    page.url.searchParams.get("setup") === "1" ? setupAgentModels(worker, models.of(workerId)) : [],
  );

  const initial = $derived(
    newThreadModel(setupOptions.length ? setupOptions : options, defaults, overview.agentChoiceThreads),
  );

  const selected = $derived(picked ?? initial.option);

  // Not picked and the profile's default: "" (the thread follows the profile's default model).
  const model = $derived(!selected || (!picked && !initial.remembered && selected.isDefault) ? "" : selected.model);
  const requestedEffort = $derived(saved.choices.effort ?? (!picked ? initial.effort : undefined));

  const effort = $derived(
    requestedEffort && selected?.efforts.some((e) => e.id === requestedEffort) ? requestedEffort : undefined,
  );

  const serviceTier = $derived(
    supportedServiceTier(selected, saved.choices.serviceTier ?? (!picked ? initial.serviceTier : undefined)),
  );

  // The advisor follows the defaults (Settings → Threads, the project's) until you choose one here; the choice stays
  // with the new-thread draft and goes with its content (`composerContent.advisor`).
  // Your advisor applies where the thread will run (its workspace's project), within its project scope.
  const advisorDefault = $derived(
    effectiveDefaults(
      settings.threadDefaults,
      project ? settings.projectDefaults(project.id) : undefined,
      advisorPlacement(project, workspace),
    ).advisor,
  );

  const pickAdvisor = (advisor: AdvisorConfig | undefined) => {
    if (!saved.locked) saved.choices = { ...saved.choices, advisor };
  };

  // Only an effort the model takes (switching the workspace can change the model).
  const sentEffort = $derived(effort ?? "");

  // Your pick stays with the new-thread draft (leave and come back); unset = the defaults (Settings → Threads).
  const selectedProvider = $derived(selected && Provider[selected.provider]);
  const fullAuto = $derived(fullAutoAvailable(selectedProvider, worker?.os));
  const sandboxProfile = $derived(selectedProvider === Provider.ACP ? undefined : saved.choices.sandboxProfile);
  const sandboxProfileId = $derived(sandboxProfile?.id ?? "");
  const shellUnavailable = $derived(sandboxProfile ? sandboxShellUnavailable : undefined);

  const permissionMode = $derived(
    sandboxProfile
      ? "FULL_AUTO"
      : availablePermissionMode(
          permissionKey(saved.choices.permissionMode ?? defaults.permissionMode),
          fullAuto,
          selectedProvider,
        ),
  );

  const sandboxPicker = $derived(
    newThreadSandboxPicker(sandboxProfile, settings.sandboxProfiles, settings.loaded, {
      worker,
      provider: selected && Provider[selected.provider],
      profileId: selected?.profileId ?? "",
    }),
  );

  const sandboxRefusal = $derived(sandboxPicker.refusal);

  function pickPermissions(mode: typeof permissionMode) {
    saved.selectSandboxPermissions(PermissionMode[mode], mode === "FULL_AUTO" ? sandboxProfile : undefined);
  }

  function pickSandboxProfile(id: string) {
    const profile = settings.sandboxProfiles.find((item) => item.id === id);

    if (id && !profile) return;
    saved.selectSandboxPermissions(PermissionMode.FULL_AUTO, profile);
  }

  // A merged project choice may include a workspace from another home gateway.
  const roleProjectId = $derived(workspace?.homeProjectId || workspace?.projectId || project?.id);
  const roleScope = $derived(project?.kind === "project" && roleProjectId ? { projectId: roleProjectId } : undefined);

  const rolesOn = $derived(
    project?.kind === "project" && agentRolesEnabled(settings.threadDefaults, settings.projectDefaults(project.id)),
  );

  const role = new NewThreadRole({
    enabled: () => rolesOn,
    locked: () => busy || saved.locked,
    scope: () => roleScope,
    choices: () => saved.choices,
    setChoices: (next) => (saved.choices = next),
    options: () => options,
    selected: () => selected,
    effort: () => effort,
    pickModel,
  });

  let modelOpen = $state(false);

  // Issue access follows the chosen workspace even before a model is available.
  const sources = new MentionSources(
    () => {
      const choice = place.choice;

      return workspace && selected
        ? {
            workspaceId: workspace.id,
            provider: Provider[selected.provider],
            providerProfileId: selected.profileId,
            cwd: choice?.kind === "existing" ? choice.worktree.path : "",
          }
        : undefined;
    },
    undefined,
    () => (workspace ? { workspaceId: workspace.id } : undefined),
    () => (rolesOn ? roleScope : undefined),
  );

  // Files of the first message (uploaded as added; their ids go with the form).
  const draft = $derived(saved.files);

  // Files pasted anywhere on the page (outside a text field) or dropped on it attach to the message.
  const intake = provideFileIntake(new FileIntake());
  let busy = $state(false);
  const clientRequestId = $derived(saved.requestId);
  const quotes = useQuoteDrafts();

  const suggestions = useNewThreadSuggestion(
    () => suggestionWorkspaceId,
    () => settings.projects.get(suggestionProject?.id ?? "")?.threadSuggestions,
    () =>
      webDrafts.ready &&
      !busy &&
      !saved.locked &&
      !saved.text.length &&
      !saved.mentions.length &&
      !draft.files.length &&
      !quotes.list(saved.quoteKey).length,
  );

  function useSuggestion(issue: ui.IssueSearchMatch) {
    if (suggestions.current?.issue === issue) composer?.useIssueSuggestion(issue);
  }

  // Why the message cannot go yet (the send button is disabled and this says why).
  const blocker = $derived.by(() => {
    if (!project) return undefined;

    if (!workspace) return "no-worker" as const;

    if (unavailable || !worker?.online) return "offline" as const;

    if (overview.connection !== "live") return "gateway-offline" as const;

    if (place.loading || !workspaceForm) return "workspace-options" as const;

    if (!selected) return "no-agent" as const;

    return undefined;
  });

  const workerNote = $derived(
    blocker === "no-worker" && !placement.missingWorkspace
      ? project?.kind === "scratch"
        ? "Choose a worker with an allowed directory to start a scratch thread. Configure a worker in Settings."
        : `${project?.name} is not on any worker yet, so there is nowhere to run the thread. Add it to a worker in project settings.`
      : blocker === "offline"
        ? unavailable
          ? `${unavailable} Choose another worker to send.`
          : `${worker?.name ?? "This worker"} is offline. Start it or choose another worker to send.`
        : blocker === "gateway-offline"
          ? "Reconnect to the gateway to send."
          : blocker === "no-agent"
            ? `${worker?.name} reports no available agents. Check the worker in Settings.`
            : undefined,
  );

  const workspaceNote = $derived(place.loading ? undefined : place.error || place.refs?.detail || undefined);

  const placementNote = $derived(
    placement.missingWorkspace
      ? "This workspace is unavailable. Choose another worker."
      : place.worktreeUnavailable
        ? "This worktree is unavailable. Choose another workspace or start from the project header."
        : undefined,
  );

  const blockedReason = $derived(
    branchBusy
      ? "Switching branch…"
      : (placementNote ??
          workerNote ??
          (blocker === "workspace-options" && !place.loading
            ? (workspaceNote ?? "Workspace options are unavailable.")
            : undefined) ??
          sandboxRefusal ??
          role.problem?.text ??
          (!rolesOn && hasRoleMentions(saved.mentions) ? ROLE_MENTIONS_OFF : undefined) ??
          draft.blocker),
  );

  usePageTitle(() => [projectNameForTitle(project), "New thread"]);
</script>

<DraftPersistence draft={saved} />

<div class="relative isolate flex h-full flex-col" {@attach intake.zone}>
  {#if seasonalScene.snow}<SeasonalThreadBackdrop class="-z-10" />{/if}
  <TopBar>
    {#if project}<Crumb current={false}
        >{#snippet mark()}<ProjectMark
            name={project.name}
            kind={project.kind}
            color={project.color}
            imageBase64={project.imageBase64}
          />{/snippet}{project.name}</Crumb
      >{/if}
    <Crumb>New thread</Crumb>
  </TopBar>

  <CenteredContent bottomClass="composer-bottom" class="max-w-(--chat-width)">
    {#if !placement.waitingForScope}<NewThreadHeading
        hasProject={Boolean(project || (placement.hasTarget && overview.projectChoices.length))}
        suggestion={suggestions.current}
        onuse={useSuggestion}
        class={project ? "mb-12 sm:mb-10" : "mb-8"}
      />{/if}

    {#if placement.waitingForScope}
      <div role="status" aria-label="Loading application"><Skeleton class="h-32 w-full" /></div>
    {:else if !project && overview.projectChoices.length && placement.hasTarget}
      <div class="mx-auto w-fit max-w-full">
        <ProjectPicker projects={overview.projectChoices} value={undefined} onselect={pickProject} />
      </div>
    {:else if !project}
      <div class="grid justify-items-center gap-4 text-center">
        <p class="text-base/6 text-zinc-500 sm:text-sm/6 dark:text-zinc-400">
          Add a project directory on a worker to start a thread.
        </p>
        <ButtonLink href="/settings/projects" variant="primary">Open project settings</ButtonLink>
      </div>
    {:else}
      <form
        method="POST"
        action="?/createThread"
        class="grid gap-3 [anchor-name:--conversation-composer]"
        use:enhance={({ cancel, formData }) => {
          cancel();
          if (blocker || blockedReason || busy || saved.preparing || (shellUnavailable && saved.text.startsWith("!")))
            return;
          if (selectedProvider === Provider.ACP && saved.choices.sandboxProfile) {
            saved.selectSandboxPermissions(PermissionMode[permissionMode], undefined);
            formData.set("composerContent", toJsonString(ui.ComposerDraftContentSchema, saved.outgoing()));
          }
          busy = true;
          const projectId = workspace?.projectId ?? project?.id;
          void threadCreations
            .start(saved, formData, () => {
              if (projectId) placement.remember(projectId);
            })
            .catch(() => {
              busy = false;
            });
        }}
      >
        <input type="hidden" name="projectId" value={workspace?.projectId ?? project.id} />
        <input type="hidden" name="clientRequestId" value={clientRequestId} />
        <input
          type="hidden"
          name="composerContent"
          value={toJsonString(ui.ComposerDraftContentSchema, saved.outgoing())}
        />
        <input type="hidden" name="provider" value={selected?.provider ?? ""} />
        <input type="hidden" name="profileId" value={selected?.profileId ?? ""} />
        <input type="hidden" name="model" value={model} />
        <input type="hidden" name="effort" value={sentEffort} />
        <input type="hidden" name="serviceTier" value={serviceTier} />
        <input type="hidden" name="workspaceId" value={workspace?.id ?? ""} />
        <input type="hidden" name="permissionMode" value={permissionMode} />
        <input type="hidden" name="sandboxProfileId" value={sandboxProfileId} />
        <input type="hidden" name="agentRole" value={role.slug} />
        <input type="hidden" name="workspaceMode" value={workspaceForm?.workspaceMode ?? ""} />
        <input type="hidden" name="baseRef" value={workspaceForm?.baseRef ?? ""} />
        <input type="hidden" name="worktreeId" value={workspaceForm?.worktreeId ?? ""} />
        {#each draft.ids as id (id)}<input type="hidden" name="attachmentId" value={id} />{/each}
        {#if form?.error}<Alert tone="error">{form.error}</Alert>{/if}
        {#if placementNote}<Alert tone="warning">{placementNote}</Alert>{/if}
        {#if sandboxRefusal && !workerNote}<Alert tone="warning" title="Selected sandbox profile unavailable">
            {sandboxRefusal}
          </Alert>{/if}
        {#if devicePreferences.viewLoaded && !devicePreferences.view.onboardingSent && (capabilities?.offerOnboarding || page.url.searchParams.get("setup") === "1")}
          <FirstSendNotice />
        {/if}
        <ComposerBox
          bind:this={composer}
          shell
          {shellUnavailable}
          bind:value={saved.text}
          bind:mentions={saved.mentions}
          quoteKey={saved.quoteKey}
          {sources}
          sending={busy}
          readonly={busy || saved.locked}
          progressHref={saved.preparing && pendingRequestId ? startingPath(pendingRequestId) : undefined}
          canSend={!blocker &&
            !placementNote &&
            !sandboxRefusal &&
            !role.problem &&
            (rolesOn || !hasRoleMentions(saved.mentions)) &&
            !draft.blocker &&
            !branchBusy}
          {blockedReason}
          label="Task for the agent"
          {draft}
        >
          {#snippet drafts()}<DraftActions draft={saved} disabled={busy} />{/snippet}
          {#snippet controls()}
            <AgentRolePicker
              roles={role.roles}
              value={role.slug}
              {options}
              current={selected}
              overridden={role.overridden}
              notice={role.problem?.text}
              manageHref={project.kind === "project" && !project.nodeId
                ? `/settings/projects/${project.id}#roles`
                : undefined}
              loading={role.catalog.loading}
              error={role.catalog.error}
              onselect={(next) => role.select(next)}
              onreset={() => role.reset()}
              onchoosemodel={selected && role.problem?.chooseModel ? () => (modelOpen = true) : undefined}
              class="max-w-40"
            />
            {#if workspace && selected}
              <ModelControls
                adaptive
                {options}
                bind:modelOpen
                bind:option={
                  () => selected,
                  (next) => {
                    pickModel(next);
                    role.changed();
                  }
                }
                bind:effort={
                  () => effort,
                  (next) => {
                    saved.choices = { ...saved.choices, effort: next ?? "" };
                    role.changed();
                  }
                }
                bind:serviceTier={
                  () => serviceTier, (next) => (saved.choices = { ...saved.choices, serviceTier: next ?? "" })
                }
                showSpeed
                preferFavorites
                {workerId}
                class="flex-1 justify-end"
              >
                {#snippet after()}
                  <AdvisorPicker
                    variant="pill"
                    adaptive
                    {options}
                    value={saved.choices.advisor}
                    inherited={advisorDefault}
                    inheritLabel={advisorCopy.inherit}
                    {workerId}
                    {worker}
                    disabled={busy || saved.locked}
                    onchange={pickAdvisor}
                  />
                {/snippet}
              </ModelControls>
            {/if}
          {/snippet}
          {#snippet meta()}
            <ComposerContextRow
              hasWorkspace={Boolean(
                observedBranch || place.gitRefs || (worker?.worktrees && project.kind !== "scratch"),
              )}
              stackPlacement
            >
              {#snippet projectControl()}
                <ProjectPicker
                  projects={overview.projectChoices}
                  value={project.id}
                  onselect={pickProject}
                  class="w-full max-w-full"
                />
              {/snippet}
              {#snippet computerControl()}
                <div class="flex min-w-0 items-center">
                  <WorkerPicker
                    {project}
                    value={workspace?.id}
                    onselect={pickWorkspace}
                    warning={workerNote}
                    class="min-w-0 flex-1"
                  />
                </div>
              {/snippet}
              {#snippet workspaceControl()}
                {#if place.loading}
                  <div class="ml-2 w-24 max-w-full" role="status" aria-label="Workspace options" aria-busy="true">
                    <Skeleton class="h-4 w-full" />
                  </div>
                {:else if place.gitRefs}
                  <WorkspacePicker
                    choice={place.choice}
                    worktrees={place.worktrees}
                    disabled={!place.ready || !place.gitRefs}
                    onopen={() => void place.refresh()}
                    onselect={(choice) => {
                      if (branchBusy) return;
                      placement.freeze();
                      place.choose(choice);
                    }}
                    class="w-full max-w-full"
                    note={workspaceNote}
                    warning={Boolean(place.error)}
                  />
                {:else if workspaceNote}
                  <div class="flex min-w-0 items-center">
                    <HintIcon label="Workspace information" text={workspaceNote} warning={Boolean(place.error)} />
                    {#if place.error && !workspaceForm}
                      <Button size="xs" variant="ghost" onclick={() => void place.refresh()}>Retry</Button>
                    {/if}
                  </div>
                {/if}
              {/snippet}
              {#snippet branchControl()}
                {#if place.gitRefs && place.choice?.kind === "new"}
                  <RefPicker
                    refs={place.gitRefs}
                    branch={place.branch}
                    editable={place.ready}
                    onselect={(ref) => {
                      placement.freeze();
                      place.chooseBase(ref.name);
                    }}
                    class="w-full max-w-full"
                  />
                {:else if place.gitRefs && workspace && place.choice}
                  <WorkspaceBranch
                    {place}
                    {workspace}
                    {worker}
                    {observedBranch}
                    onbusy={(value) => {
                      if (value) placement.freeze();
                      branchBusy = value;
                    }}
                  />
                {:else if observedBranch}
                  <RefPicker branch={observedBranch} editable={false} />
                {/if}
              {/snippet}
              {#snippet permissionControl()}
                <PermissionPicker
                  provider={selectedProvider}
                  value={permissionMode}
                  {fullAuto}
                  disabled={busy || saved.locked}
                  sandboxProfileName={sandboxProfile?.name}
                  onselect={pickPermissions}
                >
                  {#snippet sandboxProfiles()}
                    <SandboxProfileMenu
                      options={sandboxPicker.options}
                      value={sandboxPicker.value}
                      onselect={pickSandboxProfile}
                    />
                  {/snippet}
                </PermissionPicker>
              {/snippet}
            </ComposerContextRow>
          {/snippet}
        </ComposerBox>
        <PendingDraft draft={saved} />
        <DraftMoveNotice draft={saved} />
      </form>
    {/if}
    {#if !project}<PendingDraft draft={saved} />{/if}
  </CenteredContent>
  <ImportSuggestion />
  <FileDropOverlay {intake} />
</div>
