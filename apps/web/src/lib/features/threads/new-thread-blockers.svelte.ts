import type { ui } from "@canopy/contracts";
import type { ProjectChoice } from "@canopy/domain/projects";
import type { ModelOption } from "#lib/features/models/catalog.ts";
import { ROLE_MENTIONS_OFF } from "#lib/features/agent-roles/enabled.ts";
import { projectHref } from "#lib/features/projects/project-list.ts";
import type { WorkspaceDraft } from "#lib/features/worktrees/workspace-draft.svelte.ts";

/** Where the new thread would run and with which agent, as its send blockers read it. */
export interface NewThreadBlockersHost {
  readonly project: () => ProjectChoice | undefined;
  readonly workspace: () => ui.Workspace | undefined;
  readonly worker: () => ui.Worker | undefined;
  readonly hasLocalWorker: () => boolean;
  /** Why the worker's computer is away. */
  readonly unavailable: () => string | undefined;
  readonly live: () => boolean;
  readonly place: WorkspaceDraft;
  /** The chosen workspace is gone (placement.missingWorkspace). */
  readonly missingWorkspace: () => boolean;
  readonly selected: () => ModelOption | undefined;
  /** A branch switch is in progress. */
  readonly branchBusy: () => boolean;
  /** Why the chosen sandbox profile cannot run here. */
  readonly sandboxRefusal: () => string | undefined;
  readonly roleProblem: () => { readonly text: string } | undefined;
  /** The message mentions agent roles where roles are off. */
  readonly roleMentionsOff: () => boolean;
  /** Why the message's files cannot go yet. */
  readonly filesBlocker: () => string | undefined;
}

/** Why the first message cannot go yet: the send button is disabled and these notes say why. */
export class NewThreadBlockers {
  readonly #host: NewThreadBlockersHost;

  constructor(host: NewThreadBlockersHost) {
    this.#host = host;
  }

  readonly blocker = $derived.by(() => {
    const host = this.#host;

    if (!host.project()) return undefined;

    // The last snapshot cannot tell us which workers are available while the gateway is away.
    if (!host.live()) return "gateway-offline" as const;

    if (!host.workspace()) return "no-worker" as const;

    if (host.unavailable() || !host.worker()?.online) return "offline" as const;

    if (host.place.loading || !host.place.form) return "workspace-options" as const;

    if (!host.selected()) return "no-agent" as const;

    return undefined;
  });

  readonly workerNote = $derived.by(() => {
    const { blocker } = this;
    const host = this.#host;

    if (blocker === "no-worker" && !host.missingWorkspace()) {
      if (!host.hasLocalWorker()) return "Connect a computer to run your agent.";

      return host.project()?.kind === "scratch"
        ? "No computer has a directory for threads outside projects. Choose a project or set a directory."
        : "This project has no workspace. Add its directory on a computer.";
    }

    if (blocker === "offline") {
      const unavailable = host.unavailable();
      const worker = host.worker();

      if (unavailable) return `${unavailable} Choose another computer to start the thread.`;

      return worker
        ? `“${worker.name}” is offline. Reconnect or choose another computer.`
        : "This computer is unavailable.";
    }

    if (blocker === "gateway-offline") return "Wait for Canopy to reconnect to the gateway before sending.";

    if (blocker === "no-agent")
      return host.worker()?.nodeId
        ? "No agent is available here. Set up an agent on the linked computer."
        : "This computer has no agent ready to start a thread.";

    return undefined;
  });

  readonly setupLink = $derived.by(() => {
    const host = this.#host;
    const project = host.project();
    const worker = host.worker();

    if (!host.live() || this.placementNote) return undefined;

    if (this.blocker === "no-worker" && host.hasLocalWorker()) {
      if (project?.kind === "project" && !project.nodeId)
        return { href: `${projectHref(project.id)}#workspaces`, label: "Open project" };

      if (project?.kind === "scratch") return { href: "/settings/workers", label: "Open settings" };
    }

    if (this.blocker === "offline" && worker && !worker.nodeId)
      return { href: `/settings/workers/${encodeURIComponent(worker.id)}`, label: "Open settings" };

    // Setup can select another computer here, but cannot configure a linked computer’s worker.
    if (this.blocker === "no-agent")
      return { href: "/setup", label: worker?.nodeId ? "Choose another computer" : "Set up an agent" };

    if (this.blocker === "no-worker" || (this.blocker === "offline" && !worker))
      return { href: "/setup", label: "Choose a computer" };

    return undefined;
  });

  readonly workspaceNote = $derived.by(() =>
    this.#host.place.loading ? undefined : this.#host.place.error || this.#host.place.refs?.detail || undefined,
  );

  readonly placementNote = $derived.by(() =>
    this.#host.missingWorkspace()
      ? "This workspace is unavailable. Choose another computer."
      : this.#host.place.worktreeUnavailable
        ? "This worktree is unavailable. Choose another workspace or start from the project header."
        : undefined,
  );

  /** Why the message cannot go yet (the send button is disabled and this says why). */
  readonly reason = $derived.by(() => {
    const host = this.#host;

    return host.branchBusy()
      ? "Switching branch…"
      : (this.placementNote ??
          this.workerNote ??
          (this.blocker === "workspace-options" && !host.place.loading
            ? (this.workspaceNote ?? "Canopy couldn’t load this workspace. Retry or choose another workspace.")
            : undefined) ??
          host.sandboxRefusal() ??
          host.roleProblem()?.text ??
          (host.roleMentionsOff() ? ROLE_MENTIONS_OFF : undefined) ??
          host.filesBlocker());
  });

  readonly canSend = $derived.by(() => {
    const host = this.#host;

    return (
      !this.blocker &&
      !this.placementNote &&
      !host.sandboxRefusal() &&
      !host.roleProblem() &&
      !host.roleMentionsOff() &&
      !host.filesBlocker() &&
      !host.branchBusy()
    );
  });
}
