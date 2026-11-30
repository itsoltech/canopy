import { Provider, type ui } from "@canopy/contracts";
import { untrack } from "svelte";
import type { DraftChoices } from "#lib/features/drafts/draft-content.ts";
import type { ModelOption } from "#lib/features/models/catalog.ts";
import type { RoleScope } from "./api.ts";
import { useAgentRoles } from "./role-catalog.svelte.ts";
import { roleAgent, roleName, type RoleAgent } from "./roles.ts";
import { ROLE_CHOICE_OFF } from "./enabled.ts";

/** What the new-thread page lends the role: its draft choices, offered models and current pick. */
export interface NewThreadRoleHost {
  /** Agent roles are on for the project (agentRolesEnabled). Off: no catalogue read, no roles offered. */
  readonly enabled: () => boolean;
  readonly locked: () => boolean;
  readonly scope: () => RoleScope | undefined;
  readonly choices: () => DraftChoices;
  readonly setChoices: (next: DraftChoices) => void;
  readonly options: () => readonly ModelOption[];
  readonly selected: () => ModelOption | undefined;
  readonly effort: () => string | undefined;
  readonly pickModel: (option: ModelOption) => void;
}

/** Why sending waits, and whether choosing a model is the way out. */
export interface RoleProblem {
  readonly text: string;
  readonly chooseModel: boolean;
}

/**
 * The project role of a new thread (docs/ui-api.md, "Role agentów"). Choosing a role sets the model and effort it
 * names. A model or effort picked afterwards is a deliberate change for this thread only; a role whose model is
 * missing here, offered by several instances or given an effort the model rejects keeps Send blocked until such a
 * pick, so the previous model never starts silently in its place. Call during component initialisation.
 */
export class NewThreadRole {
  readonly #host: NewThreadRoleHost;
  readonly #catalog: ReturnType<typeof useAgentRoles>;
  /** Slug of the role the user changed the model or effort for since choosing it. */
  #changedFor = $state("");

  constructor(host: NewThreadRoleHost) {
    this.#host = host;
    this.#catalog = useAgentRoles(() => (host.enabled() ? host.scope() : undefined));

    $effect(() => {
      const role = this.role;
      const current = host.selected();
      const draft = host.choices();

      // If placement had no models, or the previous worker's choice is gone, apply the role on this worker.
      if (host.locked() || !role || !(role.model || role.provider) || !current || this.agent?.kind !== "option") return;

      if (
        draft.provider === Provider[current.provider] &&
        draft.providerProfileId === current.profileId &&
        draft.model === current.model
      )
        return;
      untrack(() => this.select(role));
    });
  }

  get catalog() {
    return this.#catalog.state;
  }

  /** Roles that can start a thread. */
  get roles(): readonly ui.ProjectAgentRole[] {
    return this.catalog.roles.filter((role) => role.mainAgent);
  }

  get slug(): string {
    return this.#host.choices().agentRole ?? "";
  }

  get role(): ui.ProjectAgentRole | undefined {
    return this.catalog.roles.find((role) => role.slug === this.slug);
  }

  /** A role without an instance resolves its model on the chosen one first, as the gateway does when it starts. */
  get agent(): RoleAgent | undefined {
    const role = this.role;

    return role && roleAgent(role, this.#host.options(), this.#host.selected());
  }

  /** The user picked the model or effort after choosing the role. */
  get deliberate(): boolean {
    return Boolean(this.slug) && this.#changedFor === `${this.slug}|${this.#host.selected()?.key ?? ""}`;
  }

  /** The thread does not run the role's model or effort as written. */
  get overridden(): boolean {
    const agent = this.agent;

    if (!agent || agent.kind === "inherit") return false;

    if (agent.kind !== "option" || agent.effortProblem) return this.deliberate;
    const fixed = Boolean(this.role?.model || this.role?.provider);

    return (
      (fixed && this.#host.selected()?.key !== agent.option.key) ||
      (agent.effort !== undefined && this.#host.effort() !== agent.effort)
    );
  }

  /** Why the chosen role cannot start as it is; Send waits for it. */
  get problem(): RoleProblem | undefined {
    // A draft that chose a role before roles were turned off: never send it without one, never drop it silently.
    if (this.slug && !this.#host.enabled()) return { text: ROLE_CHOICE_OFF, chooseModel: false };

    if (this.slug) {
      const unverified = this.#unverified();

      if (unverified) return { text: unverified, chooseModel: false };
    }

    const agent = this.agent;

    if (!agent || !this.#host.selected() || this.deliberate) return undefined;

    if (agent.kind === "missing") return { text: `${agent.detail} Choose a model for this thread.`, chooseModel: true };

    if (agent.kind === "choose") return { text: agent.detail, chooseModel: true };

    if (agent.kind !== "option" || !agent.effortProblem || this.#host.effort()) return undefined;

    return agent.option.efforts.length > 0
      ? { text: `${agent.effortProblem} Choose an effort for this thread.`, chooseModel: false }
      : { text: `${agent.effortProblem} Choose another model for this thread.`, chooseModel: true };
  }

  /**
   * A chosen role (also one restored from a draft) sends only once this project's roles are read and it can start
   * here: until then its model and effort are unknown. "No role" always sends.
   */
  #unverified(): string | undefined {
    if (!this.#host.scope()) return "Agent roles are unavailable for this project. Choose No role to send.";

    if (!this.catalog.loaded)
      return this.catalog.error
        ? `Could not load agent roles: ${this.catalog.error.replace(/\.?$/, ".")} Choose No role to send without it.`
        : "Loading agent roles…";

    const role = this.role;

    if (!role) return `This project has no “${this.slug}” role. Choose another role.`;

    if (role.launchError) return `${roleName(role)} cannot start: ${role.launchError} Choose another role.`;

    return role.mainAgent ? undefined : `${roleName(role)} cannot start a thread. Choose another role.`;
  }

  /** A model or effort the user picked in the composer. */
  changed(): void {
    if (this.slug) this.#changedFor = `${this.slug}|${this.#host.selected()?.key ?? ""}`;
  }

  /** "No role" clears only the role: the model and effort chosen here stay. */
  select(role: ui.ProjectAgentRole | undefined): void {
    if (this.#host.locked()) return;
    this.#changedFor = "";

    if (!role) {
      this.#host.setChoices({ ...this.#host.choices(), agentRole: "" });

      return;
    }

    const agent = roleAgent(role, this.#host.options(), this.#host.selected());
    const sets = agent.kind === "option";

    if (sets && (role.model || role.provider)) this.#host.pickModel(agent.option);
    this.#host.setChoices({
      ...this.#host.choices(),
      agentRole: role.slug,
      ...(!this.#host.selected() && {
        model: undefined,
        provider: Provider.UNSPECIFIED,
        providerProfileId: "",
        effort: role.effort || undefined,
      }),
      ...(sets && agent.effort !== undefined && { effort: agent.effort }),
    });
  }

  /** Back to the role's model and effort after a change for this thread. */
  reset(): void {
    const role = this.role;

    if (role) this.select(role);
  }
}
