import { usePickerAnchor } from "../../ui/PickerPopover";
import { useMemo, useState } from "react";
import { PermissionMode, type ui } from "@canopy/contracts";
import { profileSteerSupport, supportsThreadSteer } from "@canopy/domain/harnesses";
import {
  composerChoices,
  composerMessagePermission,
  composerModelSettings,
} from "@canopy/client-state/composer-choices";
import { availablePermission } from "./permissions";
import { findChoice, useModelCatalog, type ModelChoice } from "../models/catalog";
import type { ComposerChoices } from "../composer/draft-snapshot";
import type { MobileComposerState } from "../drafts/store";
import { activeInstance, sameInstance, threadModelSections } from "./provider-switch";

/** Leave the active thread and its last turn untouched until a draft is sent. */
export function useComposerSettings(
  thread: ui.Thread | undefined,
  worker: ui.Worker | undefined,
  draft: MobileComposerState,
  { allowSwitch = false, sideThread = false }: { allowSwitch?: boolean; sideThread?: boolean } = {},
) {
  const modelAnchor = usePickerAnchor();
  const [picker, setPicker] = useState<"model" | null>(null);
  const catalog = useModelCatalog(thread?.workerId);

  const sections = useMemo(
    () => threadModelSections(thread, worker, catalog, allowSwitch),
    [thread, worker, catalog, allowSwitch],
  );

  const pick = draft.choices;
  const queued = allowSwitch && thread?.pendingProviderSelection;

  const defaults =
    queued && thread
      ? {
          ...thread,
          model: queued.model,
          effort: queued.effort,
          serviceTier: queued.serviceTier,
          lastUserTurnChoices: undefined,
        }
      : thread;

  const active = thread && activeInstance(queued || thread);

  const instance =
    allowSwitch && pick.provider ? { provider: pick.provider, profileId: pick.providerProfileId ?? "" } : active;

  const switching = Boolean(instance && active && !sameInstance(instance, active));
  const section = instance && sections.find((s) => sameInstance(s, instance));
  const selected = composerChoices(switching ? undefined : defaults, section?.choices ?? [], pick);
  const unavailable = switching && (!section || !findChoice(section, pick.model ?? ""));
  const inheritedEffort = switching ? "" : (defaults?.effort ?? "");

  const defaultEffort = selected.option?.efforts.includes(inheritedEffort)
    ? inheritedEffort
    : (selected.option?.defaultEffort ?? "");

  const current = unavailable ? undefined : selected.option;
  const permissionProvider = section?.provider ?? thread?.provider;

  const permissionOverride = availablePermission(
    permissionProvider,
    composerMessagePermission(thread, pick.permissionMode),
  );

  const inheritedPermission =
    sideThread && thread?.permissionMode === PermissionMode.FULL_ACCESS
      ? PermissionMode.FULL_AUTO
      : thread?.permissionMode;

  const permissionMode = sideThread
    ? availablePermission(permissionProvider, pick.permissionMode ?? inheritedPermission ?? selected.permissionMode)
    : permissionOverride || inheritedPermission || selected.permissionMode;

  function update(patch: Partial<ComposerChoices>) {
    if (!thread) return;

    draft.setChoices(patch);
  }

  function pickModel(choice: ModelChoice) {
    const changed = instance && !sameInstance(instance, choice);
    update({
      ...(allowSwitch && { provider: choice.provider, providerProfileId: choice.profileId }),
      model: choice.model,
      effort: !changed && choice.efforts.includes(selected.effort) ? selected.effort : choice.defaultEffort,
      serviceTier:
        !changed && (selected.serviceTier === "default" || choice.serviceTiers.includes(selected.serviceTier))
          ? selected.serviceTier
          : "",
    });
  }

  const canSteer = Boolean(
    thread &&
    supportsThreadSteer({
      provider: thread.provider,
      workerSupportsAcpSteer: worker?.acpSteer,
      profileSupportsSteer: profileSteerSupport({ profiles: catalog }, thread.provider, thread.providerProfileId),
    }),
  );

  return {
    worker,
    instance,
    usage: worker?.providerInstances.find(
      (i) => instance && i.harness === instance.provider && i.id === (instance.profileId || "native"),
    )?.usage,
    picker,
    modelAnchor,
    setPicker,
    sections,
    section,
    pickModel,
    current,
    modelSelection: current && composerModelSettings(current, selected),
    target: switching ? instance : undefined,
    canSteer,
    queueOnly: Boolean(switching || queued || !canSteer),
    unavailable,
    effort: selected.effort,
    canResetEffort: Boolean(pick.effort) || selected.effort !== defaultEffort,
    serviceTier: selected.serviceTier,
    inheritedServiceTier: switching ? "" : (defaults?.serviceTier ?? ""),
    hasConfiguredSpeed: Boolean(
      selected.serviceTier ||
      pick.serviceTier ||
      (!switching && (defaults?.serviceTier || defaults?.lastUserTurnChoices?.serviceTier)),
    ),
    permissionMode,
    permissionProvider,
    override: {
      model: selected.option?.model,
      effort: selected.effort,
      serviceTier: selected.serviceTier,
      permissionMode: permissionOverride,
    },
    update,
  };
}
