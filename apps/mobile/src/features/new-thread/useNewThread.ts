import { emptyVoiceDraft, requestVoice } from "../voice/new-thread-voice";
import { availablePermission, supportsPermission } from "../threads/permissions";
import { useDraftLocation } from "./useDraftLocation";
import type { DraftOrigin } from "./useDraftRoute";
import { materialHint, useExampleRequirements } from "./material";
import { useCallback, useRef, useState } from "react";
import { create as createMessage } from "@bufbuild/protobuf";
import { router, useFocusEffect, useIsFocused } from "expo-router";
import { PermissionMode, Provider, ui, type AdvisorConfig } from "@canopy/contracts";
import { advisorSections } from "../advisor/advisor";
import { useSession } from "../../state/session";
import { useOverview } from "../../state/overview";
import { useOverviewThreads } from "../../state/overview-threads";
import { useAppearance } from "../../state/appearance";
import type { MobileComposerState } from "../drafts/store";
import type { ModelChoice } from "../models/catalog";
import { modelSections, useModelCatalog } from "../models/catalog";
import { effectiveThreadDefaults } from "@canopy/domain/new-thread-choices";
import { newThreadDraftTarget } from "@canopy/domain/composer-drafts";
import { usePersistentMessage } from "../drafts/usePersistentMessage";
import { usePlayful } from "../playful/mode";
import { useWorkerPresence } from "../computers/presence";
import { useWorkspaceDraft } from "./useWorkspaceDraft";
import { useThreadPlacement } from "./useThreadPlacement";
import { newThreadChoices } from "./choices";
import { projectAwayReason } from "@canopy/client-state/linked-snapshot";
import { useNewThreadRole, type NewThreadRole } from "../agent-roles/useNewThreadRole";
import { hasRoleMentions, ROLE_MENTIONS_OFF } from "../agent-roles/roles";

/**
 * New thread: the project and the worker it runs on, the model and effort, the permission mode, files and the
 * first message. Everything starts from Settings → Threads (the project's defaults over yours) and what you
 * used last; what you pick here wins.
 */
export function useNewThread(origin: DraftOrigin) {
  const focused = useIsFocused();
  const overview = useOverview();
  const threads = useOverviewThreads();
  const settings = useAppearance();
  const initialLoading = !overview.loaded || (!settings.user && !settings.error);
  const message = usePersistentMessage(newThreadDraftTarget);
  const persistent = message.persistent;

  const { projects, project, workspace, worker, defaults, workerPresence, workspaceDraft, pickProject, pickWorkspace } =
    useNewThreadPlace(origin, overview, threads, settings, initialLoading, message);

  const sections = modelSections(worker, useModelCatalog(worker?.id));
  const choices = sections.flatMap((s) => s.choices);

  const compatible =
    persistent.choices.permissionMode === PermissionMode.READ_ONLY && persistent.choices.model === undefined
      ? sections.filter(
          (section) => supportsPermission(PermissionMode.READ_ONLY, section.provider) && section.choices.length,
        )
      : [];

  const { selected, model, effort, serviceTier } = newThreadChoices(
    compatible.length ? compatible : sections,
    defaults,
    choiceThreads(threads, overview.lastUsedAgent),
    persistent?.choices,
  );

  const roleProjectId =
    project?.kind === "project" ? workspace?.homeProjectId || workspace?.projectId || project.id : undefined;

  const role = useNewThreadRole({
    enabled: Boolean(focused && roleProjectId && defaults.agentRolesEnabled),
    projectId: roleProjectId,
    persistent,
    sections,
    selected,
    effort,
    serviceTier,
  });

  const mentionScope = mentionScopeOf(workspace, selected);

  const permissionMode =
    persistent.choices.permissionMode === PermissionMode.READ_ONLY
      ? PermissionMode.READ_ONLY
      : availablePermission(
          selected?.provider,
          persistent?.choices.permissionMode ?? (defaults.permissionMode || PermissionMode.ASK),
        );

  const requirements = useExampleRequirements(origin.taskId, worker, workspace, message.persistent, permissionMode);

  const blocker =
    newThreadBlocker({
      permissionMode,
      project,
      hasProjects: projects.length > 0,
      workspace,
      worker,
      reason: workerPresence.reason,
      workspaceBlocker: workspaceDraft.unavailableReason,
      selected,
      message,
      role,
    }) ?? requirements;

  const request =
    workspace && selected
      ? createMessage(ui.CreateThreadRequestSchema, {
          projectId: workspace.projectId,
          workspaceId: workspace.id,
          provider: selected.provider,
          providerProfileId: selected.profileId,
          model,
          effort,
          serviceTier,
          permissionMode,
          ...workspaceDraft.form,
          // Unset = the defaults' advisor (Settings → Threads, the project's).
          advisor: persistent?.choices.advisor,
          agentRole: role.requested,
          clientRequestId: persistent?.requestId ?? "",
        })
      : undefined;

  const sendBlocked = initialLoading || workspaceDraft.loading || workspaceDraft.branchSwitch.busy || Boolean(blocker);

  const submission = useNewThreadSubmit(request, message, sendBlocked, project, workspaceDraft, origin.discovery);

  return {
    projects,
    projectAway: (project: ui.Project) => projectAwayReason(project, overview.workers, overview.computers),
    workers: overview.workers,
    project,
    workspace,
    worker,
    sections,
    advisor: persistent?.choices.advisor,
    // Your advisor applies where the thread will run (its workspace's home project), within its project scope.
    inheritedAdvisor: effectiveThreadDefaults(
      settings.user?.threadDefaults,
      project ? settings.projectDefaults(project.id) : undefined,
      project && { id: workspace ? workspace.homeProjectId || workspace.projectId : "", kind: project.kind },
    ).advisor,
    advisorSections: advisorSections(sections),
    setAdvisor: (advisor: AdvisorConfig | undefined) => persistent?.setChoices({ advisor }),
    selected,
    effort,
    serviceTier,
    hasConfiguredSpeed: Boolean(serviceTier || persistent?.choices.serviceTier),
    permissionMode,
    message,
    workspaceDraft,
    mentionScope,
    role,
    /** The worker's presence, with its computer when that is a linked one. */
    workerPresence,
    sendBlocked,
    initialLoading,
    blocker,
    pickProject,
    pickWorkspace,
    ...roleAwareActions(modelActions(persistent, choices, selected, effort, serviceTier), role, selected),
    setPermission: (next: PermissionMode) => persistent?.setChoices({ permissionMode: next }),
    ...submission,
  };
}

function useNewThreadPlace(
  origin: DraftOrigin,
  overview: ReturnType<typeof useOverview>,
  threads: ui.Thread[],
  settings: ReturnType<typeof useAppearance>,
  initialLoading: boolean,
  message: ReturnType<typeof usePersistentMessage>,
) {
  const persistent = message.persistent;
  const projects = overview.projectChoices;
  const presence = useWorkerPresence();
  // A worker on a linked computer this one cannot reach counts as offline.
  const online = (workerId: string) => presence(overview.workers.find((w) => w.id === workerId)).online;

  const { project, workspace, defaults, pickProject, pickWorkspace, holdPlacement, manual } = useThreadPlacement({
    overview,
    threads,
    settings,
    persistent,
    online,
    initialLoading,
    origin,
    hasInput: Boolean(message.value.text || message.files.files.length || persistent?.choices.model),
  });

  const worker = overview.workers.find((w) => w.id === workspace?.workerId);
  const workerPresence = presence(worker);

  const workspaceDraft = useWorkspaceDraft(
    project?.kind === "scratch" ? undefined : workspace,
    workerPresence.online,
    worker?.worktrees ?? false,
    workspace && observedCheckoutHead(workspace, threads),
    holdPlacement,
    Boolean(persistent?.pendingCreate),
    origin.saved,
  );

  useDraftLocation(persistent, workspace, workspaceDraft, manual || origin.claimWorkspace);

  return { projects, project, workspace, worker, defaults, workerPresence, workspaceDraft, pickProject, pickWorkspace };
}

/** A workspace can change directories in place. Only show HEAD from this checkout. */
function observedCheckoutHead(workspace: ui.Workspace, threads: readonly ui.Thread[]) {
  return threads.find(
    (thread) =>
      thread.workspaceId === workspace.id &&
      thread.workerId === workspace.workerId &&
      thread.cwd === workspace.rootPath &&
      !thread.deletedAt &&
      !thread.worktree &&
      thread.checkoutHead,
  )?.checkoutHead;
}

/** A new message each render is fine: the suggestions key their requests by the scope's values. */
function mentionScopeOf(workspace: ui.Workspace | undefined, selected: ModelChoice | undefined) {
  return workspace && selected
    ? createMessage(ui.MentionScopeSchema, {
        workspaceId: workspace.id,
        provider: selected.provider,
        providerProfileId: selected.profileId,
      })
    : undefined;
}

/** Why the thread cannot start yet, first reason first. */
function newThreadBlocker({
  permissionMode,
  project,
  hasProjects,
  workspace,
  worker,
  reason,
  workspaceBlocker,
  selected,
  message,
  role,
}: {
  project: ui.Project | undefined;
  permissionMode: PermissionMode;
  hasProjects: boolean;
  workspace: ui.Workspace | undefined;
  worker: ui.Worker | undefined;
  reason: string | undefined;
  workspaceBlocker: string | undefined;
  selected: ModelChoice | undefined;
  message: ReturnType<typeof usePersistentMessage>;
  role: NewThreadRole;
}) {
  if (!project)
    return hasProjects
      ? "Choose an available project or No project."
      : "Add a project in Settings → Projects to start a thread.";

  if (!workspace) {
    if (project.workspaces.length) return "Choose an available computer for this project.";

    if (project.kind === "scratch") return "Choose a computer with a folder for threads without a project.";

    return `“${project.name}” has no workspace. Add one in Settings → Projects.`;
  }

  if (reason) return reason;

  if (!worker?.online)
    return `${worker ? "“" + worker.name + "”" : "This computer"} is offline. Start it or choose another computer.`;

  if (!selected) return `“${worker.name}” has no available agents. Check Settings → Providers.`;

  if (!supportsPermission(permissionMode, selected.provider))
    return "This model doesn’t support Read only. Choose another model or change permissions.";

  return (
    workspaceBlocker ??
    message.files.blocker ??
    materialHint(message.persistent)?.hint ??
    (role.blocks ? role.problem : undefined) ??
    (!role.scope && hasRoleMentions(message.value.mentions) ? ROLE_MENTIONS_OFF : undefined)
  );
}

/** The threads the last used agent is read from, with an archived last used one. */
function choiceThreads(threads: ui.Thread[], lastUsedAgent: ui.Thread | undefined) {
  return lastUsedAgent && !threads.some((thread) => thread.id === lastUsedAgent.id)
    ? [...threads, lastUsedAgent]
    : threads;
}

function useNewThreadSubmit(
  request: ui.CreateThreadRequest | undefined,
  message: ReturnType<typeof usePersistentMessage>,
  blocked: boolean,
  project: ui.Project | undefined,
  workspaceDraft: ReturnType<typeof useWorkspaceDraft>,
  discovery: string | undefined,
) {
  const { threadCreations, rememberThreadProject } = useSession();
  const mode = usePlayful();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const leaving = useRef(false);
  const focused = useRef(false);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;

      return () => {
        focused.current = false;
      };
    }, []),
  );

  async function create(fold: () => Promise<void>, voice = false) {
    if (leaving.current || !threadCreations || !request || blocked || message.persistent?.preparing) return;

    if (
      !focused.current ||
      workspaceDraft.branchSwitch.isSwitching() ||
      request.clientRequestId !== message.persistent.requestId ||
      materialHint(message.persistent)
    )
      return;

    if (
      voice &&
      (request.provider !== Provider.CODEX ||
        !emptyVoiceDraft(message) ||
        message.persistent.locked ||
        message.persistent.reconciling)
    )
      return;
    setError("");
    const outgoing = message.outgoing();

    const job = threadCreations.prepare(
      createMessage(ui.CreateThreadRequestSchema, {
        ...request,
        initialMessage: outgoing.text,
        playfulMode: !voice && mode.enabled,
        initialAttachmentIds: outgoing.attachmentIds,
        initialMentions: outgoing.mentions,
        initialQuotes: outgoing.quotes,
      }),
      message.persistent,
      message.files.files.flatMap((file) => (file.attachment ? [file.attachment] : [])),
      project?.name ?? "",
    );

    if (!job) {
      setError("Could not start another thread. Wait for the current preparations to finish and try again.");

      return;
    }

    const cancelVoice = voice ? requestVoice(job, threadCreations) : undefined;
    leaving.current = true;
    setBusy(true);
    rememberThreadProject(request.projectId);

    try {
      await fold();
    } finally {
      if (focused.current)
        router.replace({ pathname: "/thread-starting/[id]", params: { id: job.id, ...(discovery && { discovery }) } });
      else {
        cancelVoice?.();
        leaving.current = false;
        setBusy(false);
      }

      threadCreations.start(job.id);
    }
  }

  return { busy, error, create };
}

function modelActions(
  persistent: MobileComposerState | undefined,
  choices: ModelChoice[],
  selected: ModelChoice | undefined,
  effort: string,
  serviceTier: string,
) {
  return {
    pickModel: (key: string) => {
      const choice = choices.find((c) => c.key === key);

      if (!choice) return;
      const sameAgent = choice.provider === selected?.provider && choice.profileId === selected.profileId;

      persistent?.setChoices({
        model: choice.model,
        provider: choice.provider,
        providerProfileId: choice.profileId,
        serviceTier:
          sameAgent && (serviceTier === "default" || choice.serviceTiers.includes(serviceTier)) ? serviceTier : "",
        effort: sameAgent && choice.efforts.includes(effort) ? effort : "",
      });
    },
    setEffort: (effort: string) =>
      persistent?.setChoices({
        effort,
        provider: selected?.provider,
        providerProfileId: selected?.profileId,
      }),
    setServiceTier: (serviceTier: string) =>
      persistent?.setChoices({
        serviceTier,
        provider: selected?.provider,
        providerProfileId: selected?.profileId,
      }),
  };
}

/** A model or effort you choose settles the chosen role's preset for this thread. */
function roleAwareActions(
  actions: ReturnType<typeof modelActions>,
  role: NewThreadRole,
  selected: ModelChoice | undefined,
) {
  return {
    ...actions,
    pickModel: (key: string) => {
      actions.pickModel(key);
      role.confirm(key);
    },
    setEffort: (next: string) => {
      actions.setEffort(next);

      if (selected) role.confirm(selected.key);
    },
  };
}
