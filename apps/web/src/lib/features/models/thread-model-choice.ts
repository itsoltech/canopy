import { Provider, type ui } from "@canopy/contracts";
import { composerChoices, composerModelSettings } from "@canopy/client-state/composer-choices";
import { modelOption, type ModelOption } from "./catalog.ts";
import { instanceLabel, instanceOf, profileIdValue, providerKeyOf } from "#lib/features/threads/providers.ts";
import type { DraftChoices } from "#lib/features/drafts/draft-content.ts";

/** Later queued messages use the destination even while the old session is finishing its turn. */
export function composerModelThread(thread: ui.Thread): ui.Thread {
  const next = thread.pendingProviderSelection;

  return next
    ? {
        ...thread,
        provider: next.provider,
        providerProfileId: next.providerProfileId,
        model: next.model,
        effort: next.effort,
        serviceTier: next.serviceTier,
        lastUserTurnChoices: undefined,
        canSwitchProvider: false,
      }
    : thread;
}

export function threadModelChoice(
  thread: ui.Thread,
  options: ModelOption[],
  draft: DraftChoices,
  worker: ui.Worker | undefined,
  catalog: ui.WorkerModels | undefined,
) {
  const provider = providerKeyOf(draft.provider || thread.provider);
  const profileId = profileIdValue(draft.provider ? draft.providerProfileId : thread.providerProfileId);

  const switching = Boolean(
    draft.provider && (draft.provider !== thread.provider || profileId !== profileIdValue(thread.providerProfileId)),
  );

  const candidates = options.filter((option) => option.provider === provider && option.profileId === profileId);
  const unavailable = switching && !candidates.length;

  if (!unavailable && provider && draft.model !== undefined && !candidates.some((o) => o.model === draft.model)) {
    const instance = instanceOf(worker, provider, profileId);
    candidates.push(
      modelOption(
        provider,
        profileId,
        instance ? instanceLabel(instance) : profileId || "Device login",
        draft.model,
        catalog,
        "custom",
        instance,
      ),
    );
  }

  const selected = composerChoices(
    switching ? undefined : thread,
    candidates.map((option) => ({
      ...option,
      efforts: option.efforts.map((e) => e.id),
      serviceTiers: option.serviceTiers.map((tier) => tier.id),
      option,
    })),
    draft,
  );

  return { ...selected, switching, unavailable };
}

export function modelSettings(option: ModelOption, settings: { effort: string; serviceTier: string }) {
  return composerModelSettings(
    { provider: Provider[option.provider], profileId: option.profileId, model: option.model },
    settings,
  );
}

export function switchTarget(thread: ui.Thread, option: ModelOption, continueTurnId = "") {
  return {
    provider: Provider[option.provider],
    providerProfileId: option.profileId,
    expectedProvider: thread.provider,
    expectedProviderProfileId: thread.providerProfileId,
    expectedProviderThreadId: thread.providerThreadId,
    expectedProviderBindingId: thread.providerBindingId,
    continueTurnId,
  };
}
