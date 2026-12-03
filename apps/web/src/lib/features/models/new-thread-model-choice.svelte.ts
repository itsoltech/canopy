import { PermissionMode, Provider, type ui } from "@canopy/contracts";
import type { WebComposerDraft } from "#lib/features/drafts/state.svelte.ts";
import { setupAgentModels } from "#lib/features/onboarding/setup-agent.ts";
import { modelOptions, type ModelOption } from "./catalog.ts";
import { newThreadModel } from "./new-thread-model.ts";
import { supportedServiceTier } from "./service-tier.ts";

/** What the new-thread page lends its model choice: the chosen worker, its defaults and the draft. */
export interface NewThreadModelHost {
  readonly worker: () => ui.Worker | undefined;
  /** The worker's model catalog (undefined = not reported yet). */
  readonly catalog: () => ui.WorkerModels | undefined;
  readonly threads: () => Iterable<ui.Thread>;
  /** Threads whose last choices may be offered again (`useLastAgent`). */
  readonly agentChoiceThreads: () => Iterable<ui.Thread>;
  readonly defaults: () => ui.ThreadDefaults;
  /** Opened from the agent setup: only the models that setup offers. */
  readonly setup: () => boolean;
  readonly draft: () => WebComposerDraft;
}

/**
 * The model of a new thread: options (provider × profile × model) from the worker's catalog. Until you pick one:
 * the defaults' provider, profile and model (the profile's default model when the list lacks it), else the
 * defaults' provider, else the first option (also when your pick is not offered on this workspace's worker).
 */
export class NewThreadModelChoice {
  readonly #host: NewThreadModelHost;

  constructor(host: NewThreadModelHost) {
    this.#host = host;
  }

  readonly options = $derived.by(() =>
    modelOptions({
      worker: this.#host.worker(),
      catalog: this.#host.catalog(),
      threads: this.#host.threads(),
      defaults: this.#host.defaults(),
    }),
  );

  readonly picked = $derived.by(() => {
    const { choices } = this.#host.draft();

    return this.options.find(
      (o) =>
        o.model === choices.model &&
        Provider[o.provider] === choices.provider &&
        o.profileId === choices.providerProfileId,
    );
  });

  readonly #setupOptions = $derived.by(() =>
    this.#host.setup() ? setupAgentModels(this.#host.worker(), this.#host.catalog()) : [],
  );

  readonly #initial = $derived.by(() =>
    newThreadModel(
      this.#setupOptions.length ? this.#setupOptions : this.options,
      this.#host.defaults(),
      this.#host.agentChoiceThreads(),
    ),
  );

  readonly selected = $derived.by(() => this.picked ?? this.#initial.option);

  /** Not picked and the profile's default: "" (the thread follows the profile's default model). */
  readonly model = $derived.by(() =>
    !this.selected || (!this.picked && !this.#initial.remembered && this.selected.isDefault) ? "" : this.selected.model,
  );

  readonly #requestedEffort = $derived.by(
    () => this.#host.draft().choices.effort ?? (!this.picked ? this.#initial.effort : undefined),
  );

  readonly effort = $derived.by(() =>
    this.#requestedEffort && this.selected?.efforts.some((e) => e.id === this.#requestedEffort)
      ? this.#requestedEffort
      : undefined,
  );

  readonly serviceTier = $derived.by(() =>
    supportedServiceTier(
      this.selected,
      this.#host.draft().choices.serviceTier ?? (!this.picked ? this.#initial.serviceTier : undefined),
    ),
  );

  /** Your pick stays with the new-thread draft (leave and come back). */
  pick = (option: ModelOption | undefined) => {
    if (!option) return;
    const saved = this.#host.draft();

    if (option.provider === "ACP" && saved.choices.sandboxProfile)
      saved.selectSandboxPermissions(PermissionMode.ASK, undefined);
    saved.choices = {
      ...saved.choices,
      model: option.model,
      provider: Provider[option.provider],
      providerProfileId: option.profileId,
      effort: this.effort && option.efforts.some((e) => e.id === this.effort) ? this.effort : "",
      serviceTier: supportedServiceTier(option, this.serviceTier),
    };
  };
}
