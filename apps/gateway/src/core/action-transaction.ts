import { AsyncLocalStorage } from "node:async_hooks";

const transaction = new AsyncLocalStorage<{ open: boolean }>();

export const detachActionTransaction = <A>(start: () => A): A => transaction.exit(start);

export const inActionTransaction = () => transaction.getStore()?.open === true;

export function assertWorkerRpcAllowed(command: string | undefined) {
  if (inActionTransaction()) throw new Error(`Cannot send worker RPC ${command} inside actions.transaction`);
}

/** Detached callbacks can inherit the async context after the transaction callback returns. */
export function runActionTransaction<A>(perform: () => Promise<A>): Promise<A> {
  const marker = { open: true };

  return transaction.run(marker, async () => {
    try {
      return await perform();
    } finally {
      marker.open = false;
    }
  });
}
