import { Code, ConnectError } from "@connectrpc/connect";
import { ReplySuggestionExpired, RequestExpired } from "../store/errors.ts";
import { Predicate, Option, Schema } from "effect";
import { isErrorObject } from "../errors.ts";
import { ConnectorFailure } from "../connectors/store.ts";
import { InvalidError, UnavailableError } from "../core/core-context.ts";
import {
  InstanceConflict,
  Invalid,
  NotFound,
  QueueConflict,
  ScheduleConflict,
  SettingsConflict,
  WorktreeSettingsConflict,
} from "../store/index.ts";

export async function guard<A>(run: () => Promise<A>): Promise<A> {
  try {
    return await run();
  } catch (error) {
    throw toConnectError(error);
  }
}

/** Provider credentials: unexpected failures must never log SQL parameters or request data. */
export async function credentialGuard<A>(run: () => Promise<A>): Promise<A> {
  try {
    return await run();
  } catch (cause) {
    const error = unwrap(cause);

    if (error instanceof Invalid || error instanceof InvalidError)
      throw new ConnectError(error.message, Code.InvalidArgument);

    if (error instanceof NotFound) throw new ConnectError(error.message, Code.NotFound);

    if (error instanceof InstanceConflict) throw new ConnectError(error.message, Code.FailedPrecondition);

    if (error instanceof UnavailableError) throw new ConnectError(error.message, Code.Unavailable);

    throw new ConnectError("Provider operation failed; check the configuration and try again", Code.Internal);
  }
}

/** Credential boundaries never log raw causes, including SQL bound parameters. */
export async function connectorGuard<A>(run: () => Promise<A>): Promise<A> {
  try {
    return await run();
  } catch (error) {
    let current = error;

    for (let i = 0; i < 6 && isErrorObject(current); i++, current = current.cause) {
      if (current instanceof ConnectorFailure) throw new ConnectError(current.message, Code.InvalidArgument);
    }

    throw new ConnectError("Connector operation failed. Check the configuration and try again.", Code.InvalidArgument);
  }
}

/** Domain errors keep their meaning; anything else is internal and not echoed with details. */
export function toConnectError(cause: unknown): ConnectError {
  if (cause instanceof ConnectError) return cause;
  const error = unwrap(cause);

  if (error instanceof NotFound) return new ConnectError(error.message, Code.NotFound);

  if (error instanceof RequestExpired) return new ConnectError(error.message, Code.FailedPrecondition);

  if (error instanceof ReplySuggestionExpired) return new ConnectError(error.message, Code.FailedPrecondition);

  if (error instanceof Invalid || error instanceof InvalidError)
    return new ConnectError(error.message, Code.InvalidArgument);

  if (error instanceof UnavailableError) return new ConnectError(error.message, Code.Unavailable);

  if (
    error instanceof SettingsConflict ||
    error instanceof InstanceConflict ||
    error instanceof QueueConflict ||
    error instanceof ScheduleConflict ||
    error instanceof WorktreeSettingsConflict
  )
    return new ConnectError(error.message, Code.FailedPrecondition);
  const constraint = constraintOf(error ?? cause);

  if (constraint === "worktree_available")
    return new ConnectError("worktree removed or cleanup in progress", Code.FailedPrecondition);

  if (constraint === "worktree_branch_available")
    return new ConnectError(
      "Worktree cleanup is in progress. Wait for it to finish, then retry.",
      Code.FailedPrecondition,
    );

  if (constraint === "thread_worktree_preparing")
    return new ConnectError("This thread's worktree is not ready.", Code.FailedPrecondition);

  if (constraint) return new ConnectError(`rejected by ${constraint}`, Code.FailedPrecondition);
  console.error(cause);

  return new ConnectError("internal error", Code.Internal);
}

/** Effect failures surface as FiberFailure-like wrappers; find the original error. */
export function unwrap(cause: unknown) {
  let current = cause;

  for (let i = 0; i < 5 && isErrorObject(current); i++) {
    if (
      current instanceof NotFound ||
      current instanceof Invalid ||
      current instanceof InvalidError ||
      current instanceof UnavailableError ||
      current instanceof SettingsConflict ||
      current instanceof ScheduleConflict ||
      current instanceof QueueConflict ||
      current instanceof InstanceConflict ||
      current instanceof WorktreeSettingsConflict
    ) {
      return current;
    }

    current = current.cause;
  }

  return cause instanceof InstanceConflict ? cause : undefined;
}

function sqliteTriggerConstraint(message: string): string | undefined {
  switch (message) {
    case "worktree removed or cleanup in progress":
      return "worktree_available";
    case "Worktree cleanup is in progress. Wait for it to finish, then retry.":
      return "worktree_branch_available";
    case "This thread is still preparing its worktree.":
      return "thread_worktree_preparing";
    default:
      return undefined;
  }
}

const decodeSqliteTrigger = Schema.decodeUnknownOption(
  Schema.Struct({ code: Schema.Literal("SQLITE_CONSTRAINT_TRIGGER"), message: Schema.String }),
);

const decodeReason = Schema.decodeUnknownOption(Schema.Struct({ reason: Schema.Unknown }));

export function constraintOf(cause: unknown): string | undefined {
  const queue: unknown[] = [cause];

  for (let i = 0; i < 12 && queue.length > 0; i++) {
    const current = queue.shift();

    if (!isErrorObject(current)) continue;

    if (Predicate.isString(current.constraint)) return current.constraint;

    const trigger = decodeSqliteTrigger(current);

    if (Option.isSome(trigger)) {
      const mapped = sqliteTriggerConstraint(trigger.value.message);

      if (mapped) return mapped;
    }

    const reason = decodeReason(current);

    if (Option.isSome(reason) && reason.value.reason !== undefined) queue.push(reason.value.reason);

    if (current.cause !== undefined) queue.push(current.cause);
  }

  return undefined;
}
