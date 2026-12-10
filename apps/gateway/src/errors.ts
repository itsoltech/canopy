import { Predicate } from "effect";

/**
 * Gateway errors shared by the core and the domain services (docs/architecture.md, "Usługi domenowe").
 * This module is a leaf: it imports nothing from `core/` or another domain directory.
 */

export class UnavailableError extends Error {
  override readonly name = "UnavailableError";
}

export class InvalidError extends Error {
  override readonly name = "InvalidError";
}

/** A reason for the model, found while executing (e.g. a cron the parser rejects). */
export class BusRefusal extends Error {
  override readonly name = "Invalid";
}

/** A bot thread call outside the threads its conversation may reach. */
export const THREAD_AUDIENCE_ERROR = "Choose a thread delegated from this conversation, or start a new thread here.";

/** A worker's explicit refusal of a query, with its error code. */
export class WorkerQueryError extends InvalidError {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Error wrappers may be plain driver objects or Errors; their metadata remains untrusted. */
export function isErrorObject(cause: unknown): cause is { cause?: unknown; detail?: unknown; constraint?: unknown } {
  return cause !== null && typeof cause === "object";
}

/** Message with its causes (driver errors keep the useful part, e.g. the violated constraint, in the cause). */
export function describeError(cause: unknown): string {
  const parts: string[] = [];

  for (let current = cause, i = 0; current && i < 5; i++) {
    const message = current instanceof Error ? current.message : String(current);
    const detail = isErrorObject(current) ? current.detail : undefined;
    parts.push(Predicate.isString(detail) && detail ? `${message} (${detail})` : message);

    if (!isErrorObject(current)) break;
    current = current.cause;
  }

  return [...new Set(parts)].join(": ");
}
