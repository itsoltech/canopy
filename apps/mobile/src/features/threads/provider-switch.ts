import { create } from "@bufbuild/protobuf";
import { ui, PermissionMode, Provider, type ProfileModels } from "@canopy/contracts";
import { supportsThreadPermission } from "@canopy/domain/harnesses";
import { defaultModel, modelSections, profileValue, type ModelSection } from "../models/catalog";

export interface ThreadProvider {
  provider: Provider;
  profileId: string;
}

export function sameInstance(a: ThreadProvider, b: ThreadProvider) {
  return a.provider === b.provider && profileValue(a.profileId) === profileValue(b.profileId);
}

export function activeInstance(thread: Pick<ui.Thread, "provider" | "providerProfileId">): ThreadProvider {
  return { provider: thread.provider, profileId: profileValue(thread.providerProfileId) };
}

function compatible(thread: ui.Thread, worker: ui.Worker, target: ModelSection) {
  if (!supportsThreadPermission(target.provider, thread.permissionMode)) return false;

  if (
    thread.permissionMode === PermissionMode.FULL_AUTO &&
    target.provider === Provider.CLAUDE &&
    worker.os === "win32"
  )
    return false;
  const binding = thread.sandboxProfile;

  if (!binding) return true;

  const report = worker.profiles.find(
    (entry) => entry.id === (target.profileId || "native") && entry.providers.includes(target.provider),
  );

  return Boolean(
    binding.profile &&
    worker.configVersion === worker.appliedVersion &&
    report?.available &&
    (binding.profile.allowedDomains.length ? report.sandboxSupport?.domains : report.sandboxSupport?.offline),
  );
}

export function threadModelSections(
  thread: ui.Thread | undefined,
  worker: ui.Worker | undefined,
  catalog: ProfileModels[],
  allowSwitch: boolean,
) {
  if (!thread) return [];

  const queued = allowSwitch ? thread.pendingProviderSelection : undefined;
  const instance = activeInstance(queued ?? thread);
  const sections = modelSections(worker, catalog, instance, allowSwitch && thread.canSwitchProvider);

  if (!allowSwitch || (!thread.canSwitchProvider && !queued)) return sections;

  if (worker?.online && !queued) {
    const alternatives = modelSections(worker, catalog, undefined, true);
    sections.push(
      ...alternatives.filter((section) => !sameInstance(section, instance) && compatible(thread, worker, section)),
    );
  }

  for (const section of sections) {
    if (section.choices.length) continue;

    const listed = catalog.find(
      (profile) => profile.provider === section.provider && profileValue(profile.profileId) === section.profileId,
    );

    if (!listed?.models.length) {
      const saved = queued?.model ?? thread.lastUserTurnChoices?.model ?? thread.model;
      section.choices.push(defaultModel(section, sameInstance(section, instance) ? saved : ""));
    }
  }

  return sections;
}

/** The expected session and binding are captured with the intent and survives an uncertain acknowledgement. */
export function switchRequest(
  thread: ui.Thread,
  target: ThreadProvider,
  message: ui.SendMessageRequest,
  continueTurnId = "",
) {
  return create(ui.SwitchThreadProviderRequestSchema, {
    provider: target.provider,
    providerProfileId: target.profileId,
    expectedProvider: thread.provider,
    expectedProviderProfileId: thread.providerProfileId,
    expectedProviderThreadId: thread.providerThreadId,
    expectedProviderBindingId: thread.providerBindingId,
    continueTurnId,
    message,
  });
}
