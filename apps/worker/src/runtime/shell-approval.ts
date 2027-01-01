import { create } from "@bufbuild/protobuf";
import { timestampDate, timestampFromDate } from "@bufbuild/protobuf/wkt";
import { type AgentToolCall, InteractionKind, InteractionRequestSchema } from "@canopy/contracts";
import type { HostContext } from "./host-context.ts";
import { secretPatterns, projectSecretJournalValues, redactSecretText } from "./project-secret-guard.ts";
import { threadSecretOutputGuard } from "./thread-secrets.ts";

const APPROVAL_MS = 120_000;

// Do not let invisible direction changes or terminal controls obscure an approval.
export function validShellCommand(command: string) {
  return command.trim().length > 0 && !/[\p{Bidi_Control}\p{Cs}]|[^\P{Cc}\t\n]/u.test(command);
}

export function validShellDirectory(path: string | undefined): path is string {
  return !!path && path.length <= 16_384 && !/[\p{Bidi_Control}\p{Cs}\uFFFD]/u.test(path);
}

function displayDirectory(cwd: string) {
  return /[\p{Cc}]|\s$/u.test(cwd) ? JSON.stringify(cwd) : cwd;
}

export async function approveShellRequest(
  ctx: HostContext,
  call: AgentToolCall,
  command: string,
  cwd: string | undefined,
  signal: AbortSignal,
  reason = "This command runs in the thread’s persistent shell. Earlier commands can change how it runs.",
) {
  const { threadId, turnId, itemId } = call;
  const { redact } = threadSecretOutputGuard(threadId);
  const requestJson = JSON.stringify({ command, cwd: cwd && displayDirectory(cwd), reason });
  const patterns = secretPatterns(projectSecretJournalValues(threadId));

  // Never authorize an operation from an incomplete or redacted card.
  if (redact(requestJson) !== requestJson || redactSecretText(requestJson, patterns) !== requestJson) return false;

  const until = Math.min(Date.now() + APPROVAL_MS, call.expiresAt ? timestampDate(call.expiresAt).getTime() : Infinity);

  if (until <= Date.now() || signal.aborted) return false;

  const request = create(InteractionRequestSchema, {
    requestId: crypto.randomUUID(),
    threadId,
    turnId,
    itemId,
    kind: InteractionKind.PERMISSION,
    toolName: call.toolName,
    expiresAt: timestampFromDate(new Date(until)),
    requestJson,
  });

  const waiting = AbortSignal.any([signal, AbortSignal.timeout(Math.max(0, until - Date.now()))]);
  const answer = await ctx.ops.interact(request, waiting);

  return (
    !waiting.aborted &&
    Date.now() < until &&
    answer.allow &&
    !answer.cancelled &&
    !answer.updatedInputJson &&
    answer.requestId === request.requestId
  );
}
