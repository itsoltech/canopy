import { AsyncLocalStorage } from "node:async_hooks";
import type { Effect, ManagedRuntime } from "effect";
import type { CoreServices } from "./core/core-context.ts";

type Runtime<R> = Pick<ManagedRuntime.ManagedRuntime<R, never>, "runPromise">;

interface ActionScope {
  run: Runtime<CoreServices>["runPromise"];
  after: (() => void | Promise<void>)[];
  open: boolean;
}

// One scope per runtime: a linked gateway may use another database on this same async chain.
const scopes = new WeakMap<Runtime<never>, AsyncLocalStorage<ActionScope>>();

export function activeAction(runtime: Runtime<never>) {
  const scope = scopes.get(runtime)?.getStore();

  return scope?.open ? scope : undefined;
}

export async function withActionScope<A>(runtime: Runtime<never>, scope: ActionScope, perform: () => Promise<A>) {
  let storage = scopes.get(runtime);

  if (!storage) {
    storage = new AsyncLocalStorage<ActionScope>();
    scopes.set(runtime, storage);
  }

  try {
    return await storage.run(scope, perform);
  } finally {
    scope.open = false;
  }
}

export function runDatabase<A, E, R extends CoreServices>(
  runtime: Runtime<R>,
  effect: Effect.Effect<A, E, R>,
  options?: Effect.RunOptions,
): Promise<A> {
  const scope = activeAction(runtime);

  return scope ? scope.run(effect, options) : runtime.runPromise(effect, options);
}
