import { AsyncLocalStorage } from "node:async_hooks";

const transaction = new AsyncLocalStorage<ReadonlyArray<{ open: boolean }>>();

export const detachActionTransaction = <A>(start: () => A): A => transaction.exit(start);

export const inActionTransaction = () => transaction.getStore()?.some((scope) => scope.open) === true;

export function assertWorkerRpcAllowed(command: string | undefined) {
  if (inActionTransaction())
    throw new Error(`Cannot send worker RPC ${command} inside actions.transaction or actions.action`);
}

/** Detached callbacks can inherit the async context after the transaction callback returns. */
export function runActionTransaction<A>(perform: () => Promise<A>): Promise<A> {
  const marker = { open: true };

  // A callback that outlives a savepoint is still fenced by its enclosing transaction.
  return transaction.run([...(transaction.getStore() ?? []), marker], async () => {
    try {
      return await perform();
    } finally {
      marker.open = false;
    }
  });
}
