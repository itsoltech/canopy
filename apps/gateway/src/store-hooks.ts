import { enqueueThreadFinish } from "./finish-check/thread-source.ts";
import { claimAdvisorReaction } from "./finish-check/admission.ts";
import { Layer } from "effect";
import { admitBotCommand } from "./bots/harness-admission.ts";
import { disconnectBotThreads } from "./bots/module-disconnect.ts";
import { botModuleTransition } from "./bots/module-transition.ts";
import { configLock, configSettingsChanged } from "./config-sync/persistence.ts";
import { projectTransaction, recordProjects } from "./config-sync/project-records.ts";
import { configTransaction, recordProviders } from "./config-sync/provider-records.ts";
import { checkSuggestionChange } from "./connectors/thread-suggestion-access.ts";
import { pauseThreadImports } from "./imports/transitions.ts";
import { startDeletedThreadPurge } from "./maintenance/thread-retention.ts";
import { StoreHooks, type ConfigJournal, type StoreHookSet, type UsageLedger } from "./store/hooks.ts";
import { accountThreadUsage } from "./usage/accounting.ts";
import { lockUsageOwner } from "./usage/storage.ts";

/** Live owners of the work store transactions delegate (store/hooks.ts). Each entry defers to its module at call time. */

export const configJournal: ConfigJournal = {
  lock: (sql, owner) => configLock(sql, owner),
  transaction: (sql, effect) => configTransaction(sql, effect),
  projectTransaction: (sql, effect) => projectTransaction(sql, effect),
  recordProviders: (sql) => recordProviders(sql),
  recordProjects: (sql) => recordProjects(sql),
  settingsChanged: (sql, owner, before, after) => configSettingsChanged(sql, owner, before, after),
};

export const usageLedger: UsageLedger = {
  account: (sql, threadId, event) => accountThreadUsage(sql, threadId, event),
  lockOwner: (sql, owner) => lockUsageOwner(sql, owner),
};

export const storeHooks: StoreHookSet = {
  enqueueThreadFinish,
  claimAdvisorReaction,
  config: configJournal,
  usage: usageLedger,
  modules: {
    pauseImports: (sql, owner) => pauseThreadImports(sql, owner),
    botsChanged: (sql, owner, enabled) => botModuleTransition(sql, owner, enabled),
    disconnectBotThreads: (sql, owner) => disconnectBotThreads(sql, owner),
  },
  purgeDeletedThreads: (sql, owner, threadIds) => startDeletedThreadPurge(sql, owner, threadIds),
  admitBotCommand: (sql, commandId, input, handoff) => admitBotCommand(sql, commandId, input, handoff),
  checkSuggestionChange: (sql, owner, project, previous, next, verifiedRevision) =>
    checkSuggestionChange(sql, owner, project, previous, next, verifiedRevision),
};

export const storeHooksLayer = Layer.succeed(StoreHooks, storeHooks);
