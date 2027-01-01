<script lang="ts">
  import { projectNameForTitle, usePageTitle } from "#lib/page-title.svelte.ts";
  import { onNavigate } from "$app/navigation";
  import { page } from "$app/state";
  import { Provider, type ui } from "@canopy/contracts";
  import { hasComposerContent, newThreadDraftTarget } from "@canopy/domain/composer-drafts";
  import { splitId } from "@canopy/domain/computers";
  import { untrack } from "svelte";
  import { webDrafts } from "#lib/features/drafts/local.svelte.ts";
  import DraftPersistence from "#lib/features/drafts/DraftPersistence.svelte";
  import DraftActions from "#lib/features/drafts/DraftActions.svelte";
  import PendingDraft from "#lib/features/drafts/PendingDraft.svelte";
  import { startingPath, threadCreations } from "#lib/features/threads/thread-creation.svelte.ts";
  import { focusComposerOnEntry } from "#lib/features/threads/new-thread-composer-entry.svelte.ts";
  import type { ProjectChoice } from "@canopy/domain/projects";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { awayReason } from "#lib/features/computers/computers.ts";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { effectiveDefaults } from "#lib/features/settings/thread-defaults.ts";
  import { useNewThreadPlacement } from "#lib/features/projects/new-thread-placement.svelte.ts";
  import { trackDraftPlacement } from "#lib/features/projects/draft-placement.svelte.ts";
  import ProjectPicker from "#lib/features/projects/ProjectPicker.svelte";
  import { codexVoiceMode } from "#lib/features/voice/realtime-voice.ts";
  import VoiceButton from "#lib/features/voice/VoiceButton.svelte";
  import ComposerBox from "#lib/features/threads/components/ComposerBox.svelte";
  import NewThreadHeading from "#lib/features/threads/components/NewThreadHeading.svelte";
  import NewThreadTasks from "#lib/features/threads/components/NewThreadTasks.svelte";
  import { missingMaterial } from "#lib/features/explore/example-input.ts";
  import { useNewThreadSuggestion } from "#lib/features/threads/new-thread-suggestion.svelte.ts";
  import { useQuoteDrafts } from "#lib/features/quotes/quote-drafts.svelte.ts";
  import { FileIntake, provideFileIntake } from "#lib/features/attachments/file-intake.svelte.ts";
  import FileDropOverlay from "#lib/features/attachments/FileDropOverlay.svelte";
  import { draftLimits } from "#lib/features/attachments/draft.svelte.ts";
  import { MentionSources } from "#lib/features/mentions/sources.svelte.ts";
  import { useModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
  import { NewThreadRole } from "#lib/features/agent-roles/new-thread-role.svelte.ts";
  import { agentRolesEnabled, hasRoleMentions } from "#lib/features/agent-roles/enabled.ts";
  import { advisorPlacement } from "#lib/features/models/advisor.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import CenteredContent from "#lib/shared/ui/CenteredContent.svelte";
  import ProjectMark from "#lib/shared/ui/ProjectMark.svelte";
  import Skeleton from "#lib/shared/ui/Skeleton.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import ImportSuggestion from "#lib/features/imports/ImportSuggestion.svelte";
  import { WorkspaceDraft } from "#lib/features/worktrees/workspace-draft.svelte.ts";
  import { NewThreadModelChoice } from "#lib/features/models/new-thread-model-choice.svelte.ts";
  import { NewThreadPermissions } from "#lib/features/threads/new-thread-permissions.svelte.ts";
  import NewThreadAgentControls from "#lib/features/threads/components/NewThreadAgentControls.svelte";
  import NewThreadContextRow from "#lib/features/threads/components/NewThreadContextRow.svelte";
  import NewThreadForm from "#lib/features/threads/components/NewThreadForm.svelte";
  import { NewThreadBlockers } from "#lib/features/threads/new-thread-blockers.svelte.ts";
  import { newThreadSeed } from "#lib/features/threads/new-thread-seed.ts";
  import { keepDraftLink, resumeLink, sendDraftLink } from "#lib/features/github/link-new-thread.svelte.ts";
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
  const saved = $derived(webDrafts.get(newThreadDraftTarget, draftLimits(settings)));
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

  trackDraftPlacement(() => ({ draft: saved, search: page.url.search, workspace, manual: placement.picked }), place);

  onNavigate(({ from, to, type }) => {
    if (to?.route.id === "/threads/new" && (type === "link" || from?.url.search !== to.url.search)) {
      return () => {
        placement.reset();
        place.reset();
      };
    }
  });

  let branchBusy = $state(false);

  let creation = $state<NewThreadForm>();
  let composer = $state<ComposerBox>();

  focusComposerOnEntry(
    () => composer,
    () => busy || saved.locked,
    () => placement.resuming || Boolean(missingInput),
  );

  const pickProject = (next: ProjectChoice) => {
    if (!branchBusy && !saved.locked) placement.pickProject(next);
  };

  const pickWorkspace = (next: ui.Workspace) => {
    if (!branchBusy && !saved.locked) placement.pickWorkspace(next);
  };

  const models = useModelCatalog();
  const workerId = $derived(workspace?.workerId ?? "");

  const modelChoice = new NewThreadModelChoice({
    worker: () => worker,
    catalog: () => models.of(workerId),
    threads: () => overview.threads.values(),
    agentChoiceThreads: () => overview.agentChoiceThreads,
    defaults: () => defaults,
    setup: () => page.url.searchParams.get("setup") === "1",
    draft: () => saved,
  });

  $effect(() => {
    const draft = saved;

    if (pendingRequestId && webDrafts.ready)
      untrack(() => {
        threadCreations.resume(pendingRequestId, draft);
        resumeLink(pendingRequestId);
      });
  });

  const selected = $derived(modelChoice.selected);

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

  const permissions = new NewThreadPermissions({
    selected: () => selected,
    worker: () => worker,
    draft: () => saved,
    defaults: () => defaults,
    profiles: () => settings.sandboxProfiles,
    profilesLoaded: () => settings.loaded,
  });

  const sandboxRefusal = $derived(permissions.sandboxRefusal);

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
    options: () => modelChoice.options,
    selected: () => selected,
    effort: () => modelChoice.effort,
    pickModel: modelChoice.pick,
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
  const quotes = useQuoteDrafts();

  const cited = $derived(quotes.list(saved.quoteKey).length > 0);

  const missingInput = $derived(
    !draft.attached.length && !saved.mentions.length && !cited ? missingMaterial(saved.text) : undefined,
  );

  const empty = $derived(!saved.text.length && !saved.mentions.length && !draft.attached.length && !cited);
  const editable = $derived(webDrafts.ready && !busy && !saved.locked && !placement.waitingForScope);
  const suggest = $derived(editable && empty);

  const suggestions = useNewThreadSuggestion(
    () => suggestionWorkspaceId,
    () => settings.projects.get(suggestionProject?.id ?? "")?.threadSuggestions,
    () => suggest,
  );

  function useSuggestion(issue: ui.IssueSearchMatch) {
    if (suggestions.current?.issue === issue) composer?.useIssueSuggestion(issue);
  }

  // A page outside Threads (Review in thread, Start thread) seeds the first message once the composer and the saved draft
  // are ready, for this gateway scope and the workspace it asked for. A pull request link stays with the draft until it
  // is sent (link-new-thread). Leaving before that drops the seed.
  $effect(() => () => newThreadSeed.drop());

  $effect(() => {
    const box = composer;

    if (!box || !webDrafts.ready || saved.locked || placement.waitingForScope) return;

    untrack(() => {
      const seed = newThreadSeed.take(capabilities?.clientPreferencesScope ?? "", page.url);

      if (seed?.issue) box.useIssueSuggestion(seed.issue, seed.lead);
      else if (seed?.text) box.useSeedText(seed.text, seed.lead);

      if (seed?.link) keepDraftLink(seed.link);
    });
  });

  // The link goes with the send only while the draft names the pull request and targets a workspace of its repository.
  const sending = (requestId: string) =>
    sendDraftLink(requestId, { text: saved.text, mentions: saved.mentions }, workspace?.id ?? "");

  // Why the message cannot go yet: the send button is disabled and these say why.
  const blockers = new NewThreadBlockers({
    project: () => project,
    workspace: () => workspace,
    worker: () => worker,
    hasLocalWorker: () => overview.ownWorkers.some((item) => !item.revokedAt),
    unavailable: () => unavailable,
    live: () => overview.connection === "live",
    place,
    missingWorkspace: () => placement.missingWorkspace,
    selected: () => selected,
    branchBusy: () => branchBusy,
    sandboxRefusal: () => sandboxRefusal,
    roleProblem: () => role.problem,
    roleMentionsOff: () => !rolesOn && hasRoleMentions(saved.mentions),
    filesBlocker: () => draft.blocker ?? missingInput?.hint,
  });

  usePageTitle(() => [projectNameForTitle(project), "New thread"]);
</script>

<DraftPersistence draft={saved} />

<div class="relative flex h-full flex-col" {@attach intake.zone}>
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
        suggestion={suggestions.current}
        onuse={useSuggestion}
        class={[
          project ? "mb-12 sm:mb-10" : "mb-8",
          project && !suggestions.enabled && "max-sm:[@media(max-height:44rem)]:sr-only",
        ]}
      />{/if}

    {#if placement.waitingForScope}
      <div role="status" aria-label="Loading application"><Skeleton class="h-32 w-full" /></div>
    {:else if !project && overview.projectChoices.length && placement.hasTarget}
      <div class="mx-auto grid w-fit max-w-full justify-items-center gap-2">
        {#if placement.resuming}
          <p role="status" class="text-center text-base/6 text-muted sm:text-sm/6">
            Choose a project to continue your draft.
          </p>
        {/if}
        <ProjectPicker projects={overview.projectChoices} value={undefined} onselect={pickProject} />
      </div>
    {:else if !project}
      <div class="grid justify-items-center gap-4 text-center">
        {#if overview.connection === "live"}
          <p class="text-base/6 text-muted sm:text-sm/6">Choose a computer to run your agent.</p>
          <ButtonLink href="/setup" variant="primary">Set up Canopy</ButtonLink>
        {:else}
          <p class="text-base/6 text-muted sm:text-sm/6" role="status">
            {overview.connection === "unavailable"
              ? "Reconnect to the gateway to start a thread."
              : "Waiting for the gateway…"}
          </p>
        {/if}
      </div>
    {:else}
      <NewThreadForm
        bind:this={creation}
        draft={saved}
        projectId={workspace?.projectId ?? project.id}
        workspaceId={workspace?.id ?? ""}
        model={modelChoice}
        {permissions}
        agentRole={role.slug}
        {place}
        error={form?.error}
        placementNote={blockers.placementNote}
        sandboxNotice={blockers.workerNote ? undefined : sandboxRefusal}
        blocked={Boolean(blockers.blocker || blockers.reason)}
        bind:busy
        onremember={(id) => placement.remember(id)}
        onsending={sending}
      >
        {#if blockers.setupLink && blockers.workerNote}
          <Alert tone="warning">
            {blockers.workerNote}
            <TextLink
              href={blockers.setupLink.href}
              onclick={() => {
                if (worker && !worker.nodeId) devicePreferences.setView({ onboardingWorkerId: worker.id });
              }}>{blockers.setupLink.label}</TextLink
            >
          </Alert>
        {/if}
        <ComposerBox
          bind:this={composer}
          newThread
          shell
          casualPlaceholder
          shellUnavailable={permissions.shellUnavailable}
          bind:value={saved.text}
          bind:mentions={saved.mentions}
          quoteKey={saved.quoteKey}
          {sources}
          sending={busy}
          readonly={busy || saved.locked}
          progressHref={saved.preparing && pendingRequestId ? startingPath(pendingRequestId) : undefined}
          canSend={blockers.canSend}
          blockedReason={blockers.reason}
          label="Task for the agent"
          {draft}
        >
          {#snippet drafts()}<DraftActions draft={saved} disabled={busy} />{/snippet}
          {#snippet context()}
            {#if permissions.provider === Provider.CODEX && capabilities?.supportsMethod("WatchCodexVoice") !== false}
              <VoiceButton
                mode={codexVoiceMode(worker, selected?.profileId)}
                disabled={!webDrafts.ready || busy || saved.locked || !blockers.canSend}
                reason={empty ? blockers.reason : "Clear the draft before starting voice mode."}
                onstart={(trigger) => creation?.startVoice(trigger)}
                class="pointer-coarse:mr-1.5 pointer-coarse:ml-2.5"
              />
            {/if}
          {/snippet}
          {#snippet controls()}
            <NewThreadAgentControls
              {project}
              hasWorkspace={Boolean(workspace)}
              {worker}
              {workerId}
              {role}
              choice={modelChoice}
              draft={saved}
              {advisorDefault}
              disabled={busy || saved.locked}
              bind:modelOpen
            />
          {/snippet}
          {#snippet meta()}
            <NewThreadContextRow
              {project}
              {workspace}
              {worker}
              {place}
              {permissions}
              workerNote={blockers.setupLink ? undefined : blockers.workerNote}
              workspaceNote={blockers.workspaceNote}
              disabled={busy || saved.locked}
              bind:branchBusy
              onproject={pickProject}
              onworkspace={pickWorkspace}
              onfreeze={() => placement.freeze()}
            />
          {/snippet}
        </ComposerBox>
      </NewThreadForm>
    {/if}
    {#if !project}<PendingDraft draft={saved} />{/if}
    <NewThreadTasks
      {missingInput}
      prompt={editable ? saved.text : ""}
      mentions={saved.mentions}
      files={draft.attached}
      oninsert={editable && !cited ? composer?.useSeedText : undefined}
      ondisabled={() => composer?.focus(true)}
      project={suggestionProject ?? project}
      {worker}
      suggest={suggest && !suggestions.current?.issue}
      class="mt-4"
    />
  </CenteredContent>
  {#if settings.tipsEnabled}
    <div class="shrink-0 [&>*]:static">
      <ImportSuggestion class="pb-4" />
    </div>
  {/if}
  <FileDropOverlay {intake} />
</div>
