import { Code, ConnectError } from "@connectrpc/connect";

type Log = (message: string) => void;

const reports = new WeakMap<Log, Map<string, { at: number; suppressed: number }>>();

/** Use a fixed operation description. Errors can carry SQL parameters, credentials and upstream bodies. */
export function backgroundFailure(operation: string, log: Log = console.warn) {
  return (cause: unknown): undefined => {
    // ManagedRuntime rejects new work with this literal after dispose(), including outstanding timer callbacks.
    if (cause === "ManagedRuntime disposed") return;
    let operations = reports.get(log);

    if (!operations) {
      operations = new Map();
      reports.set(log, operations);
    }

    const now = performance.now();
    const previous = operations.get(operation);

    if (previous && now - previous.at < 60_000) {
      previous.suppressed++;

      return;
    }

    operations.set(operation, { at: now, suppressed: 0 });

    const code =
      cause instanceof ConnectError &&
      Number.isInteger(cause.code) &&
      cause.code >= Code.Canceled &&
      cause.code <= Code.Unauthenticated
        ? ` (RPC code ${cause.code})`
        : "";

    const repeated = previous?.suppressed ? ` (${previous.suppressed} repeats suppressed)` : "";

    try {
      log(operation + code + repeated);
    } catch {
      // A broken log sink must not reject a detached task or replace the caller's original error.
    }
  };
}
