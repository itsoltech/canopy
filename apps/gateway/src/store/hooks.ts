import type { JsonValue } from "@bufbuild/protobuf";
import type { RunBotTurn, ThreadEvent, ui } from "@canopy/contracts";
import { Context, type Effect } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import type { Invalid } from "./errors.ts";

/**
 * Work that store transactions run but other gateway modules own. The store stays a leaf layer
 * (docs/architecture.md): it calls these with its own SQL client, so each hook commits or rolls back
 * with the store write. `apps/gateway/src/store-hooks.ts` provides the live implementations.
 */

type Sql = SqlClient.SqlClient;

type Write<A = void, E = never> = Effect.Effect<A, SqlError.SqlError | E>;

/** config-sync: the owner's config clock and the shared config journal. */
export interface ConfigJournal {
  /** Serializes with config-sync for one owner inside the caller's transaction. */
  lock(sql: Sql, owner: string): Write<unknown>;
  /** A transaction ordered after config-sync for every owner. */
  transaction<A, E, R>(sql: Sql, effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | SqlError.SqlError, R>;
  /** Like `transaction`, and records every owner's projects before committing. */
  projectTransaction<A, E, R>(sql: Sql, effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | SqlError.SqlError, R>;
  recordProviders(sql: Sql): Write;
  recordProjects(sql: Sql): Write;
  settingsChanged(sql: Sql, owner: string, before: Record<string, JsonValue>, after: Record<string, JsonValue>): Write;
}

/** usage: per-turn accounting inside the ingest transaction. */
export interface UsageLedger {
  account(sql: Sql, threadId: string, event: ThreadEvent): Write;
  /** Orders accounting for one owner before thread locks are taken. */
  lockOwner(sql: Sql, owner: string): Write;
}

/** Owners of module-scoped state that react when the threads or bots module changes. */
export interface ModuleHooks {
  pauseImports(sql: Sql, owner: string): Write;
  botsChanged(sql: Sql, owner: string, enabled: boolean): Write;
  disconnectBotThreads(sql: Sql, owner: string): Write;
}

export interface StoreHookSet {
  enqueueThreadFinish(sql: Sql, owner: string, turnId: string): Write;
  claimAdvisorReaction(sql: Sql, turnId: string): Write<boolean>;
  readonly config: ConfigJournal;
  readonly usage: UsageLedger;
  readonly modules: ModuleHooks;
  /** maintenance: starts purging the content of threads deleted in this transaction. */
  purgeDeletedThreads(sql: Sql, owner: string, threadIds: readonly string[]): Write;
  /** bots: false when a bot harness command may no longer reach its worker. */
  admitBotCommand(sql: Sql, commandId: string, input: RunBotTurn, handoff: boolean): Write<boolean>;
  /** connectors: refuses a Linear suggestion account the project cannot use or that changed since review. */
  checkSuggestionChange(
    sql: Sql,
    owner: string,
    project: string,
    previous: JsonValue | undefined,
    next: ui.ThreadSuggestionSettings | undefined,
    verifiedRevision: string | undefined,
  ): Write<void, Invalid>;
}

export class StoreHooks extends Context.Service<StoreHooks, StoreHookSet>()("canopy/gateway/StoreHooks") {}
