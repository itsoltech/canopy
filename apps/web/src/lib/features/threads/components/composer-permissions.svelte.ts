import { PermissionMode, Provider, type ui } from "@canopy/contracts";
import { supportsThreadPermission } from "@canopy/domain/harnesses";
import { codexMessagePermission, composerMessagePermission } from "@canopy/client-state/composer-choices";
import type { WebComposerDraft } from "#lib/features/drafts/state.svelte.ts";
import { HttpError } from "#lib/shared/http.ts";
import { updateThread, updateTurnPermissions } from "../api.ts";
import {
  fullAutoAvailable,
  observedPermission,
  permissionKey,
  permissionLabel,
  type PermissionDisplayMode,
  type PermissionModeKey,
} from "../labels.ts";

interface Context {
  thread: ui.Thread;
  worker: ui.Worker | undefined;
  running: boolean;
  runningTurn: ui.Turn | undefined;
  saved: WebComposerDraft;
  onturn: ((turn: ui.Turn) => void) | undefined;
}

/** One permission choice shared by the message, editor and pending-approval tray. */
export class ComposerPermissionsState {
  busy = $state(false);
  error = $state("");
  #confirmed = $state.raw<{ source: ui.Thread; updated: ui.Thread }>();
  #previous = $state.raw<{ turnId: string; mode: PermissionDisplayMode }>();
  constructor(private readonly context: () => Context) {}

  get #thread() {
    const { thread } = this.context();

    const confirmed = this.#confirmed;

    if (!confirmed || confirmed.updated.id !== thread.id) return thread;

    // A pre-selection watch frame can arrive after the save reply. It cannot undo the first explicit choice.
    if (confirmed.updated.permissionModeSelected && !thread.permissionModeSelected) return confirmed.updated;

    return thread === confirmed.source ? confirmed.updated : thread;
  }
  get liveTurnId() {
    const { thread, worker, running, runningTurn } = this.context();

    if (!this.sandboxProfile && running && thread.provider === Provider.CLAUDE && worker?.claudeLivePermissions)
      return runningTurn?.id || undefined;
  }
  get sandboxProfile() {
    return this.#thread.sandboxProfile?.profile;
  }
  get claudeDefault() {
    const thread = this.#thread;

    return thread.provider === Provider.CLAUDE ? observedPermission(thread.permissionMode) : undefined;
  }
  get #codexDefault() {
    const thread = this.#thread;

    return thread.provider === Provider.CODEX ? permissionKey(thread.permissionMode) : undefined;
  }
  #changesDefault(next: PermissionModeKey) {
    return (
      !this.#thread.permissionModeSelected ||
      next !== this.#codexDefault ||
      this.context().saved.choices.permissionMode !== undefined
    );
  }
  get #canRepeatMode() {
    return this.#thread.permissionModeSelected && this.nextTurnMode !== undefined;
  }
  get confirmFullAccess() {
    return Boolean(
      (this.#codexDefault && this.#changesDefault("FULL_ACCESS")) ||
      (this.#canRepeatMode && this.value === "FULL_ACCESS"),
    );
  }
  get locked() {
    return this.busy || Boolean(this.#codexDefault && this.context().saved.locked);
  }
  get messageMode() {
    const { saved } = this.context();
    const thread = this.#thread;

    if (this.sandboxProfile) return PermissionMode.UNSPECIFIED;

    const mode =
      thread.provider === Provider.CODEX
        ? (saved.pendingSend?.permissionMode ?? codexMessagePermission(thread, saved.choices.permissionMode))
        : composerMessagePermission(thread, saved.choices.permissionMode);

    return supportsThreadPermission(this.provider, mode) ? mode : PermissionMode.ASK;
  }
  get #messageValue() {
    return permissionKey(this.messageMode || this.#thread.permissionMode);
  }
  get value(): PermissionDisplayMode {
    const { runningTurn } = this.context();

    if (!this.liveTurnId || !runningTurn) return this.#messageValue;

    if (this.#previous?.turnId === runningTurn.id) return this.#previous.mode;

    // Claude can start a follow-up without a gateway command or a reported mode.
    return observedPermission(runningTurn.permissionMode);
  }
  get nextTurnMode(): PermissionModeKey | undefined {
    if (!this.liveTurnId || this.#messageValue === this.value) return undefined;

    return this.#messageValue;
  }
  get scope(): "message" | "now" | "next" | undefined {
    const { running, runningTurn } = this.context();

    if (this.liveTurnId) return "now";

    if (
      (this.#codexDefault || this.#thread.permissionModeSelected) &&
      this.value !== permissionKey(this.#thread.permissionMode)
    )
      return "message";

    if (this.claudeDefault && !this.sandboxProfile) return "next";

    if (running && (!this.#codexDefault || runningTurn?.permissionMode !== PermissionMode[this.#messageValue]))
      return "next";

    return undefined;
  }
  get explanation() {
    const hint = this.#scopeHint;

    return hint && this.claudeDefault && !this.sandboxProfile
      ? `${hint} To change the thread default, open “Permissions…” in the command palette.`
      : hint;
  }
  get #scopeHint() {
    const profile = this.sandboxProfile;

    if (profile) return `This thread uses “${profile.name}”.`;

    if (this.#codexDefault) {
      const description =
        this.scope === "message"
          ? `The thread uses ${permissionLabel(this.#thread.permissionMode)}. Choose a mode to set it for future turns.`
          : "New turns in this thread use this mode.";

      return this.context().running
        ? `${description} Steered messages use the running turn’s permissions.`
        : description;
    }

    if (this.liveTurnId) {
      const approvals = "Full access also allows pending permissions. Other modes keep pending shell approvals.";

      const action =
        this.value === "UNKNOWN"
          ? "Canopy can’t verify this turn’s permissions. Choose a mode for this turn and your next queued message."
          : this.#canRepeatMode
            ? "Pick the current mode again to use it for your next queued message."
            : "Changes apply to this turn and your next queued message.";

      return `${action} ${approvals}`;
    }

    if (this.claudeDefault && !this.context().running) return "Choose permissions for your next message.";

    if (this.scope === "message")
      return this.context().running
        ? "Applies to your next queued turn. Steered messages use the running turn’s permissions."
        : "Future messages without a draft choice use the thread’s permissions.";

    return this.scope === "next"
      ? "Applies to the next turn. This turn and its pending approvals stay unchanged."
      : undefined;
  }
  get provider() {
    const thread = this.#thread;
    const target = this.context().saved.choices.provider || thread.pendingProviderSelection?.provider;

    return target === Provider.ACP ? target : thread.provider;
  }
  get fullAuto() {
    return fullAutoAvailable(this.provider, this.context().worker?.os);
  }
  async #saveDefault(next: PermissionModeKey) {
    const { thread, saved } = this.context();
    const draftMode = saved.choices.permissionMode;
    this.busy = true;

    try {
      const updated = await updateThread(thread.id, { permissionMode: next });

      if (!updated) throw new Error("Missing thread");
      this.#confirmed = { source: thread, updated };

      if (draftMode !== undefined && saved.choices.permissionMode === draftMode)
        saved.choices = { ...saved.choices, permissionMode: undefined };
    } catch (cause) {
      this.error =
        cause instanceof HttpError
          ? cause.message
          : "Could not save thread permissions. Check the connection, then retry.";
    } finally {
      this.busy = false;
    }
  }
  async select(next: PermissionModeKey) {
    if (this.locked || this.sandboxProfile) return;
    const { thread, saved, onturn } = this.context();
    this.error = "";

    if (this.#codexDefault) {
      if (this.#changesDefault(next)) await this.#saveDefault(next);

      return;
    }

    const turnId = this.liveTurnId;

    if (!turnId || (next === this.value && this.#canRepeatMode)) {
      saved.choices = { ...saved.choices, permissionMode: PermissionMode[next] };

      return;
    }

    if (next === this.value) return;
    this.#previous = { turnId, mode: this.value };
    this.busy = true;

    try {
      const turn = await updateTurnPermissions(thread.id, turnId, next);
      saved.choices = { ...saved.choices, permissionMode: turn.permissionMode };
      onturn?.(turn);
    } catch (cause) {
      this.error =
        cause instanceof HttpError && [404, 409].includes(cause.status)
          ? "The turn changed before permissions were updated. Choose permissions again for the current turn."
          : "Could not change permissions. Check the worker connection, then choose permissions again.";
    } finally {
      this.#previous = undefined;
      this.busy = false;
    }
  }
}
