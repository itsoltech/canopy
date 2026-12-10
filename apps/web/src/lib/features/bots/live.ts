import { splitId } from "@canopy/domain/computers";
import { supportsIsolatedRuns } from "@canopy/domain/harnesses";
import { providerKeyOf } from "#lib/features/threads/providers.ts";
import type { bots, ui } from "@canopy/contracts";
import { modelOption, type ModelOption } from "#lib/features/models/catalog.ts";
import { instanceKeyOf, instanceName } from "#lib/features/providers/instances.ts";
import type { BotProviderInstance } from "./wizard/draft.ts";
import {
  approvalView,
  botEntries,
  botParticipant,
  dateOf,
  displayText,
  exchangeEntries,
  type ConversationView,
} from "@canopy/domain/bot-chat";

export { approvalView, botEntries, botParticipant, displayText, exchangeEntries };

export function botConversation(
  bot: bots.Bot,
  pinnedIds: readonly string[] = [],
  executing = false,
  delegatedThreadsWorking?: number | null,
): ConversationView {
  const last = bot.lastMessage;

  return {
    id: bot.id,
    nodeId: bot.nodeId,
    kind: "direct",
    bots: [botParticipant(bot)],
    unread: bot.unreadCount,
    executing,
    delegatedThreadsWorking,
    archived: bot.archived,
    pinned: !bot.archived && pinnedIds.includes(bot.id),
    pinOrder: pinnedIds.indexOf(bot.id),
    createdAt: bot.createdAt ? dateOf(bot.createdAt) : undefined,
    ...(last && {
      lastMessage: {
        senderId: last.senderId === "user" ? "me" : last.senderId,
        text: displayText(last),
        at: dateOf(last.createdAt),
        failed: last.failed,
      },
    }),
  };
}

/** Models reported by workers for each official harness instance. */
export function botWizardInstances(
  instances: readonly ui.ProviderInstance[],
  catalogs: readonly ui.WorkerModels[],
): BotProviderInstance[] {
  return instances.flatMap((instance) => {
    const provider = providerKeyOf(instance.harness);

    if (!provider || !supportsIsolatedRuns(instance.harness)) return [];

    const name = instanceName(instance);
    const models = new Map<string, ModelOption>();
    const favorites = instance.models?.favorites ?? [];

    const optionFor = (id: string, catalog?: ui.WorkerModels): ModelOption => {
      const option = modelOption(provider, instance.id, name, id, catalog, catalog ? "catalog" : "custom", instance);
      const favoriteIndex = favorites.findIndex((model) => model === option.model || option.aliases?.includes(model));

      return { ...option, favoriteIndex: favoriteIndex < 0 ? undefined : favoriteIndex };
    };

    for (const catalog of catalogs) {
      const profile = catalog.profiles.find((p) => p.provider === instance.harness && p.profileId === instance.id);

      for (const info of profile?.models ?? []) {
        const id = info.id;

        if (info.hidden || !id || models.has(id)) continue;
        models.set(id, optionFor(id, catalog));
      }
    }

    // Custom models remain usable when no worker has ever reported this instance.
    for (const id of instance.models?.custom ?? []) {
      if (!models.has(id) && !instance.models?.hidden.includes(id))
        models.set(id, {
          ...optionFor(id),
          efforts: [],
          defaultEffort: undefined,
          serviceTiers: [],
        });
    }

    return [
      {
        id: instanceKeyOf(instance),
        models: [...models.values()].sort(
          (a, b) => (a.favoriteIndex ?? favorites.length) - (b.favoriteIndex ?? favorites.length),
        ),
        automaticModels: [...models.values()].filter(
          (model) =>
            instance.models?.custom.includes(model.model) ||
            catalogs.some(
              (c) =>
                !c.workerId.includes("~") &&
                c.profiles.some(
                  (p) =>
                    p.provider === instance.harness &&
                    p.profileId === instance.id &&
                    p.models.some((m) => !m.hidden && m.id === model.model),
                ),
            ),
        ),
        modelsByWorker: new Map(
          catalogs.map((catalog) => {
            const profile = catalog.profiles.find(
              (p) => p.provider === instance.harness && p.profileId === instance.id,
            );

            return [
              catalog.workerId,
              (profile?.models ?? []).filter((m) => !m.hidden).map((m) => optionFor(m.id, catalog)),
            ];
          }),
        ),
      },
    ];
  });
}

/** Prefer an online worker for a new bot without removing offline choices from the picker. */
export function botCreationInstances(
  instances: readonly ui.ProviderInstance[],
  catalogs: readonly ui.WorkerModels[],
  workers: readonly ui.Worker[],
): BotProviderInstance[] {
  return botWizardInstances(instances, catalogs).map((instance) => {
    const custom = instances.find((p) => instanceKeyOf(p) === instance.id)?.models?.custom;
    const readyByWorker = new Map<string, readonly ModelOption[]>();
    const local: Set<string>[] = [];

    for (const worker of workers) {
      const provider = worker.providerInstances.find((p) => instanceKeyOf(p) === instance.id);

      if (!worker.online || !provider?.enabled || !provider.available) continue;
      const status = provider.status;
      const account = status?.account ?? provider.account;

      const ready =
        (!status || (status.reported && status.synced)) &&
        !["signed_out", "expired", "error"].includes(account?.state ?? "");

      const models = ready ? (instance.modelsByWorker?.get(worker.id) ?? []) : [];
      readyByWorker.set(worker.id, models);

      // Automatic placement routes by instance. Its model must work on every candidate.
      if (!worker.nodeId) local.push(new Set([...models.map((m) => m.model), ...(ready ? (custom ?? []) : [])]));
    }

    return {
      ...instance,
      readyModelsByWorker: readyByWorker,
      readyAutomaticModels: instance.models.filter((m) => local.length > 0 && local.every((ids) => ids.has(m.model))),
    };
  });
}

/** Pin a local worker only when Automatic cannot reliably place a supported model. */
export function defaultBotWorker(instances: readonly BotProviderInstance[]): string {
  if (instances.some((i) => (i.readyAutomaticModels ?? i.automaticModels ?? i.models).length)) return "";

  for (const instance of instances) {
    for (const [id, models] of instance.readyModelsByWorker ?? []) {
      if (models.length && !splitId(id).node) return id;
    }
  }

  return "";
}

export function botInstancesOnWorker(
  instances: readonly BotProviderInstance[],
  workerId: string,
): readonly BotProviderInstance[] {
  if (workerId) return instances.map((i) => ({ ...i, models: i.modelsByWorker?.get(workerId) ?? [] }));

  return instances.map((instance) => ({ ...instance, models: instance.automaticModels ?? instance.models }));
}
