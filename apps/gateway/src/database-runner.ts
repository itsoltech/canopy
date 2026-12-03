import { AsyncLocalStorage } from "node:async_hooks";
import { detachSqliteLease } from "@canopy/db/sqlite-client";
import { detachActionTransaction } from "./core/action-transaction.ts";
import type { Effect, ManagedRuntime } from "effect";
import type { CoreServices } from "./core/core-context.ts";

type Runtime<R> = Pick<ManagedRuntime.ManagedRuntime<R, never>, "runPromise">;

interface ActionScope {
  run: Runtime<CoreServices>["runPromise"];
  after: (() => void | Promise<void>)[];
  open: boolean;
}

// One scope per runtime: a linked gateway may use another database on this same async chain.
const scopes = new AsyncLocalStorage<ReadonlyMap<Runtime<never>, ActionScope>>();

export function activeAction(runtime: Runtime<never>) {
  const scope = scopes.getStore()?.get(runtime);

  return scope?.open ? scope : undefined;
}

export async function withActionScope<A>(runtime: Runtime<never>, scope: ActionScope, perform: () => Promise<A>) {
  const nested = new Map(scopes.getStore()).set(runtime, scope);

  try {
    return await scopes.run(nested, perform);
  } finally {
    scope.open = false;
  }
}

/** Start independent work from the root, including timers, promise handlers and worker RPC. */
export function detachDatabaseScope<A>(start: () => A): A {
  return scopes.exit(() => detachSqliteLease(() => detachActionTransaction(start)));
}

/** Publish a mutation's wake-up only once the enclosing action has committed. */
export function afterDatabaseCommit(runtime: Runtime<never>, start: () => void): void {
  const scope = activeAction(runtime);

  if (scope) scope.after.push(start);
  else detachDatabaseScope(start);
}

export function runDetachedDatabase<A, E, R>(
  runtime: Runtime<R>,
  effect: Effect.Effect<A, E, R>,
  options?: Effect.RunOptions,
) {
  return detachDatabaseScope(() => runtime.runPromise(effect, options));
}

export function runDetachedDatabaseExit<A, E, R>(
  runtime: Pick<ManagedRuntime.ManagedRuntime<R, never>, "runPromiseExit">,
  effect: Effect.Effect<A, E, R>,
) {
  return detachDatabaseScope(() => runtime.runPromiseExit(effect));
}

export function runDatabase<A, E, R extends CoreServices>(
  runtime: Runtime<R>,
  effect: Effect.Effect<A, E, R>,
  options?: Effect.RunOptions,
): Promise<A> {
  const scope = activeAction(runtime);

  return scope ? scope.run(effect, options) : runtime.runPromise(effect, options);
}
