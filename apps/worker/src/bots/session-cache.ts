import { roomSessionPrefix } from "./room-session.ts";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { Predicate, Schema } from "effect";
import { operationHistoryFingerprints } from "@canopy/domain/bot-operation-history";
import type { RunBotTurn } from "@canopy/contracts";

// Both cache keys change on upgrade/downgrade because older workers cannot track supplied operation records.
const operationHistoryVersion = 1;

const Fingerprints = Schema.Record(Schema.String, Schema.String);

const PermissionSnapshot = Schema.Struct({
  key: Schema.String,
  source: Schema.String,
  accounts: Fingerprints,
  connectorTools: Fingerprints,
  tools: Fingerprints,
  files: Schema.Boolean,
  webAccess: Schema.Boolean,
});

const SavedSession = Schema.Struct({
  id: Schema.String,
  key: Schema.String,
  cursor: Schema.optionalKey(Schema.String),
  restrictedSource: Schema.optionalKey(Schema.String),
  usedTools: Schema.optionalKey(Schema.Array(Schema.String)),
  pending: Schema.optionalKey(Schema.Array(Schema.String)),
  permissions: Schema.optionalKey(PermissionSnapshot),
  suppliedOperations: Schema.optionalKey(Schema.Array(Schema.String)),
  invalidated: Schema.optionalKey(Schema.Literals(["history_read", "operation_read", "attachment_read"])),
});

function withheldTools(input: RunBotTurn) {
  return !input.conversationId && input.sharedSession?.sourceScopedContext ? input.sharedSession.withheldTools : [];
}

function permissionSnapshot(input: RunBotTurn): typeof PermissionSnapshot.Type | undefined {
  const shared = input.sharedSession;

  if (!shared?.continuityKey) return undefined;
  const digest = (value: string) => createHash("sha256").update(value).digest("hex");

  const toolAccounts = Object.entries(shared.connectorToolFingerprints).map(
    ([name, binding]) => [name, binding.split("/", 1)[0] ?? ""] as const,
  );

  if (toolAccounts.some(([, account]) => !Object.hasOwn(shared.connectorFingerprints, account))) return undefined;

  return {
    key: digest(
      JSON.stringify([
        operationHistoryVersion,
        shared.continuityKey,
        input.model,
        input.effort,
        input.webAccess,
        input.files,
      ]),
    ),
    source: input.conversationId,
    accounts: shared.connectorFingerprints,
    connectorTools: Object.fromEntries(toolAccounts),
    tools: Object.fromEntries(
      [...input.tools, ...withheldTools(input)].map((tool) => [
        tool.name,
        digest(JSON.stringify([tool, shared.connectorToolFingerprints[tool.name]])),
      ]),
    ),
    files: input.files,
    webAccess: input.webAccess,
  };
}

function permissionsCompatible(saved: typeof SavedSession.Type, current: typeof PermissionSnapshot.Type | undefined) {
  const previous = saved.permissions;

  if (!current || !previous || previous.key !== current.key || previous.source !== current.source) return false;
  const used = new Set(saved.usedTools);
  const usedAccounts = new Set([...used].map((name) => previous.connectorTools[name]));

  return (
    Object.entries(previous.accounts).every(([id, fingerprint]) =>
      Object.hasOwn(current.accounts, id) ? current.accounts[id] === fingerprint : !usedAccounts.has(id),
    ) &&
    Object.entries(previous.tools).every(([name, fingerprint]) =>
      Object.hasOwn(current.tools, name) ? current.tools[name] === fingerprint : !used.has(name),
    ) &&
    Object.keys(current.tools).every(
      (name) => Object.hasOwn(previous.tools, name) || Object.hasOwn(current.connectorTools, name),
    )
  );
}

export function permissionNotice(previous?: typeof PermissionSnapshot.Type, current?: typeof PermissionSnapshot.Type) {
  if (!previous || !current || previous.source !== current.source) return "";

  const added = Object.keys(current.tools)
    .filter((name) => !Object.hasOwn(previous.tools, name))
    .sort();

  const removed = Object.keys(previous.tools)
    .filter((name) => !Object.hasOwn(current.tools, name))
    .sort();

  const changes = [
    added.length ? `Now available: ${added.join(", ")}.` : "",
    removed.length ? `No longer available: ${removed.join(", ")}.` : "",
    previous.files !== current.files ? `File access is now ${current.files ? "enabled" : "disabled"}.` : "",
    previous.webAccess !== current.webAccess ? `Web access is now ${current.webAccess ? "enabled" : "disabled"}.` : "",
  ].filter(Boolean);

  return changes.length
    ? ["Canopy updated your permissions for this turn. Use the current tool catalog.", ...changes].join("\n")
    : "";
}

function readSavedSession(sessionPath: string) {
  if (!existsSync(sessionPath)) return undefined;

  if (lstatSync(sessionPath).isSymbolicLink()) throw new Error("Invalid bot session file");

  try {
    return Schema.decodeUnknownSync(SavedSession)(JSON.parse(readFileSync(sessionPath, "utf8")));
  } catch {
    return null;
  }
}

function sessionKey(input: RunBotTurn) {
  return (
    createHash("sha256")
      // Rebuild older sessions: their transcripts may already contain user skills or instructions.
      .update(
        JSON.stringify({
          isolation: 2,
          operationHistoryVersion,
          // Discard sessions whose user turns mixed historical files with newly attached files.
          attachmentContext: 2,
          webAccess: input.webAccess,
          files: input.files,
          model: input.model,
          effort: input.effort,
          tools: input.sharedSession ? undefined : input.tools,
          // Older gateways send no stable key. Rebuilding on their full prompt is conservative:
          // it may rotate on time/context changes, but never silently keeps edited instructions.
          configuration: input.sharedSession?.configurationKey || input.configurationKey || input.instructions,
        }),
      )
      .digest("hex")
  );
}

function cacheReason(
  input: RunBotTurn,
  saved: ReturnType<typeof readSavedSession>,
  key: string,
  current: ReturnType<typeof permissionSnapshot>,
  operations: ReadonlySet<string>,
  room: ReturnType<typeof roomSessionPrefix>,
) {
  if (saved === null) return "invalid_local_session";

  if (!saved) {
    const prior = room?.hasPriorEntries ?? Boolean(input.historyJson && input.historyJson !== "[]");

    return prior ? "no_local_session" : "no_prior_context";
  }

  if (saved.pending?.length) return "pending_input";

  const shared = input.sharedSession;
  const login = shared?.loginContinuation;

  const approvedLogin =
    !!login?.grantId &&
    !room &&
    !input.conversationId &&
    !shared?.browserReport &&
    !!current &&
    !!withheldTools(input).length &&
    input.tools.some((t) => t.name === "start_thread" && !t.accountId);

  // Only a completed private session deliberately retired by the worker can be rebuilt
  // for this grant. A missing transcript or an incomplete turn still requires the owner.
  if (saved.invalidated && !approvedLogin) return saved.invalidated;

  if (!saved.id && !saved.invalidated) return "no_local_session";

  const matches = (fingerprint: string) =>
    operations.has(fingerprint) || (approvedLogin && login.operationFingerprints.includes(fingerprint));

  if (saved.suppliedOperations?.some((fingerprint) => !matches(fingerprint))) return "operation_changed";

  if (room && !room.continued) return "history_changed";

  if (shared) {
    if (saved.restrictedSource !== undefined && saved.restrictedSource !== input.conversationId)
      return "source_changed";

    if (saved.cursor === undefined) return "incomplete_turn";

    if (saved.cursor !== shared.parentCursor) return "history_changed";
    const available = new Set(input.tools.map((tool) => tool.name));

    // Revalidate against today's full permission snapshot, even during a read-only continuation.
    if (current) for (const tool of withheldTools(input)) available.add(tool.name);
    const priorTools = saved.permissions?.tools;

    if (
      saved.usedTools?.some((tool) => !available.has(tool) || (priorTools && priorTools[tool] !== current?.tools[tool]))
    )
      return "tools_changed";
  }

  if (saved.key !== key && !permissionsCompatible(saved, current)) return "configuration_changed";

  if (saved.invalidated) {
    if (saved.id || !permissionsCompatible(saved, current)) return "configuration_changed";

    return { loginRebuild: saved.invalidated };
  }

  return "compatible";
}

export function sessionCache(input: RunBotTurn, path: string) {
  const saved = readSavedSession(path);
  const key = sessionKey(input);
  const permissions = permissionSnapshot(input);
  const operations = new Set(operationHistoryFingerprints(input.historyJson));
  const room = roomSessionPrefix(input, saved?.cursor);
  const decision = cacheReason(input, saved, key, permissions, operations, room);
  const rebuildLogin = !Predicate.isString(decision);
  const reason = rebuildLogin ? decision.loginRebuild : decision;

  return {
    saved,
    key,
    permissions,
    operations,
    room,
    reason,
    rebuildLogin,
    compatible: reason === "compatible" ? saved : undefined,
  };
}
