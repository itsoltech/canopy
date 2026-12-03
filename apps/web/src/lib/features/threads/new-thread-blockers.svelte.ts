import type { ui } from "@canopy/contracts";
import type { ProjectChoice } from "@canopy/domain/projects";
import type { ModelOption } from "#lib/features/models/catalog.ts";
import { ROLE_MENTIONS_OFF } from "#lib/features/agent-roles/enabled.ts";
import type { WorkspaceDraft } from "#lib/features/worktrees/workspace-draft.svelte.ts";

/** Where the new thread would run and with which agent, as its send blockers read it. */
export interface NewThreadBlockersHost {
  readonly project: () => ProjectChoice | undefined;
  readonly workspace: () => ui.Workspace | undefined;
  readonly worker: () => ui.Worker | undefined;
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

    if (!host.workspace()) return "no-worker" as const;

    if (host.unavailable() || !host.worker()?.online) return "offline" as const;

    if (!host.live()) return "gateway-offline" as const;

    if (host.place.loading || !host.place.form) return "workspace-options" as const;

    if (!host.selected()) return "no-agent" as const;

    return undefined;
  });

  readonly workerNote = $derived.by(() => {
    const { blocker } = this;
    const host = this.#host;

    if (blocker === "no-worker" && !host.missingWorkspace()) {
      return host.project()?.kind === "scratch"
        ? "Choose a worker with an allowed directory to start a scratch thread. Configure a worker in Settings."
        : `${host.project()?.name} is not on any worker yet, so there is nowhere to run the thread. Add it to a worker in project settings.`;
    }

    if (blocker === "offline") {
      const unavailable = host.unavailable();

      return unavailable
        ? `${unavailable} Choose another worker to send.`
        : `${host.worker()?.name ?? "This worker"} is offline. Start it or choose another worker to send.`;
    }

    if (blocker === "gateway-offline") return "Reconnect to the gateway to send.";

    if (blocker === "no-agent")
      return `${host.worker()?.name} reports no available agents. Check the worker in Settings.`;

    return undefined;
  });

  readonly workspaceNote = $derived.by(() =>
    this.#host.place.loading ? undefined : this.#host.place.error || this.#host.place.refs?.detail || undefined,
  );

  readonly placementNote = $derived.by(() =>
    this.#host.missingWorkspace()
      ? "This workspace is unavailable. Choose another worker."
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
            ? (this.workspaceNote ?? "Workspace options are unavailable.")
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
