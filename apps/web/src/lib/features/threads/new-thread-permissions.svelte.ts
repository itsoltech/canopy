import { PermissionMode, Provider, type SandboxProfile, type ui } from "@canopy/contracts";
import type { WebComposerDraft } from "#lib/features/drafts/state.svelte.ts";
import type { ModelOption } from "#lib/features/models/catalog.ts";
import { availablePermissionMode, fullAutoAvailable, permissionKey, type PermissionModeKey } from "./labels.ts";
import { newThreadSandboxPicker } from "./new-thread-sandbox.ts";
import { sandboxShellUnavailable } from "./sandbox-profiles.ts";

/** What the new-thread page lends its permissions: the chosen agent and worker, the draft and the defaults. */
export interface NewThreadPermissionsHost {
  readonly selected: () => ModelOption | undefined;
  readonly worker: () => ui.Worker | undefined;
  readonly draft: () => WebComposerDraft;
  readonly defaults: () => ui.ThreadDefaults;
  /** Sandbox profiles from Settings, and whether they were read. */
  readonly profiles: () => readonly SandboxProfile[];
  readonly profilesLoaded: () => boolean;
}

/**
 * Permissions of a new thread. Your pick stays with the new-thread draft (leave and come back); unset = the
 * defaults (Settings → Threads). A sandbox profile runs the thread in full auto inside that sandbox.
 */
export class NewThreadPermissions {
  readonly #host: NewThreadPermissionsHost;

  constructor(host: NewThreadPermissionsHost) {
    this.#host = host;
  }

  readonly selected = $derived.by(() => this.#host.selected());
  readonly provider = $derived.by(() => this.selected && Provider[this.selected.provider]);
  readonly shellCommand = $derived.by(() => this.#host.draft().text.startsWith("!"));

  readonly fullAuto = $derived.by(() => fullAutoAvailable(this.provider, this.#host.worker()?.os));

  readonly sandboxProfile = $derived.by(() =>
    this.provider === Provider.ACP ? undefined : this.#host.draft().choices.sandboxProfile,
  );

  readonly sandboxProfileId = $derived.by(() => this.sandboxProfile?.id ?? "");
  readonly shellUnavailable = $derived.by(() => (this.sandboxProfile ? sandboxShellUnavailable : undefined));

  readonly mode: PermissionModeKey = $derived.by(() =>
    this.sandboxProfile
      ? "FULL_AUTO"
      : availablePermissionMode(
          permissionKey(this.#host.draft().choices.permissionMode ?? this.#host.defaults().permissionMode),
          this.fullAuto,
          this.provider,
        ),
  );

  readonly sandboxPicker = $derived.by(() => {
    return newThreadSandboxPicker(this.sandboxProfile, this.#host.profiles(), this.#host.profilesLoaded(), {
      worker: this.#host.worker(),
      provider: this.provider,
      profileId: this.selected?.profileId ?? "",
    });
  });

  readonly sandboxRefusal = $derived.by(() => this.sandboxPicker.refusal);

  pickPermissions = (mode: PermissionModeKey) => {
    this.#host
      .draft()
      .selectSandboxPermissions(PermissionMode[mode], mode === "FULL_AUTO" ? this.sandboxProfile : undefined);
  };

  pickSandboxProfile = (id: string) => {
    const profile = this.#host.profiles().find((item) => item.id === id);

    if (id && !profile) return;
    this.#host.draft().selectSandboxPermissions(PermissionMode.FULL_AUTO, profile);
  };
}
