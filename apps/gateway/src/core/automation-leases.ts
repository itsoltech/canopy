import { create } from "@bufbuild/protobuf";
import { AgentTool, type AgentToolCall, ui } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain/json";
import { LOCAL_AUTOMATION_COMPLETION_CAPABILITY } from "@canopy/domain/release/protocol";
import { matchesDesktopElevation, type DesktopElevation, type ElevatedAction } from "../store/desktop-elevation.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { automationActivity } from "./automation-activity.ts";
import type { GatewayCore } from "./core.ts";

// Browser tools that enter a project login named by their `login` argument.
const LOGIN_TOOLS = new Set([
  "agent_browser_fill_login",
  "agent_browser_fill_one_time_code",
  "agent_browser_open_with_basic_auth",
]);

export const MAX_LEASE_MS = 310_000;

export interface Authorization {
  readonly threadId: string;
  readonly turnId: string;
  cancelled: boolean;
  permissionId?: string;
  readonly signature: string;
  readonly expires: number;
  readonly connection: WorkerConnection;
  finished: boolean;
  /** The admitted Agent Browser call that may lease project logins (see loginAuthorized). */
  vaultGrantId?: string;
  vaultRequest?: string;
  admitted?: { tool: AgentTool; name: string; input: JsonObject };
  /** Outlives completion of the UAC request, but never this WorkerLink. */
  elevation?: DesktopElevation;
  requiresDesktopConsent?: boolean;
  locked?: boolean;
  lockedGrant?: string;
  activity?: { threadId: string; value: ui.ThreadAutomationActivity; expires: number };
}

// Leases are live connection state, never durable permissions or replayable agent-bus results.
const leases = new WeakMap<WorkerConnection, Map<string, Authorization>>();

/** Toggling the worker grant back on must never reactivate a previous approval. */
export function revokeDesktopInput(core: GatewayCore, connection: WorkerConnection | undefined, lockedOnly = false) {
  const current = connection && leases.get(connection);

  if (!current) return;

  for (const [id, lease] of current) {
    if (lockedOnly && !lease.locked) continue;

    if (lease.locked && lease.activity) {
      resetActivity(core, lease.threadId, id);
      delete lease.activity;
    }

    if (lease.requiresDesktopConsent) lease.cancelled = true;
    delete lease.elevation;
  }
}

function releaseLeases(core: GatewayCore, current: Map<string, Authorization>, expiredAt?: number): void {
  for (const [id, lease] of current) {
    // Completion tracking can outlive the five-minute Windows input grant.
    if (expiredAt !== undefined && lease.elevation && lease.elevation.expires <= expiredAt) delete lease.elevation;

    if (
      expiredAt !== undefined &&
      (!lease.finished || (lease.activity?.expires ?? lease.expires) > expiredAt || lease.elevation)
    )
      continue;
    current.delete(id);

    if (lease.activity) resetActivity(core, lease.activity.threadId, id);
  }
}

export function expireLocalAutomationLeases(core: GatewayCore, connection: WorkerConnection, now: number): void {
  const current = leases.get(connection);

  if (current) releaseLeases(core, current, now);
}

function resetActivity(core: GatewayCore, threadId: string, callId: string): void {
  core.hub.publishThread(
    threadId,
    create(ui.ThreadUpdateSchema, { change: { case: "automationActivityReset", value: callId } }),
  );
}

export function connectionLeases(core: GatewayCore, connection: WorkerConnection, now: number) {
  const existing = leases.get(connection);

  if (existing) {
    releaseLeases(core, existing, now);

    return existing;
  }

  const current = new Map<string, Authorization>();
  leases.set(connection, current);
  void connection.closed.then(() => {
    leases.delete(connection);
    // A replaced link can remain online in overview. Its in-flight calls can no longer report a finish.
    releaseLeases(core, current);
  });

  return current;
}

export function ensureLive(core: GatewayCore, lease: Authorization): void {
  if (
    lease.cancelled ||
    lease.expires <= Date.now() ||
    !lease.connection.isOpen ||
    core.link.connections.get(lease.connection.workerId) !== lease.connection
  )
    throw new Error("Automation authorization is no longer live");
}

export function elevatedRequest(lease: Authorization, elevation: ElevatedAction): Authorization {
  const approval = leases.get(lease.connection)?.get(elevation.id);

  if (
    !approval ||
    approval.cancelled ||
    approval.threadId !== lease.threadId ||
    approval.turnId !== lease.turnId ||
    !matchesDesktopElevation(approval.elevation, elevation.target)
  )
    throw new Error("Desktop elevation is no longer live for this window");

  return approval;
}

export function publishActivity(
  core: GatewayCore,
  request: AgentToolCall,
  lease: Authorization,
  tool: AgentTool,
  name: string,
  input: JsonObject,
) {
  const activity = automationActivity(request, lease.connection.workerId, tool, name, input);

  if (activity) {
    activity.reportsCompletion = lease.connection.hello.capabilities.includes(LOCAL_AUTOMATION_COMPLETION_CAPABILITY);

    // Keep only the scope for a full MCP request timeout after admission. Its completion may arrive
    // after the approval deadline, especially when the worker times out and cancels the call.
    if (activity.reportsCompletion) {
      lease.activity = { threadId: request.threadId, value: activity, expires: Date.now() + MAX_LEASE_MS };

      if (!lease.locked)
        core.hub.previewSources.start(request.threadId, activity, lease.connection, lease.activity.expires);
    }

    core.hub.publishThread(
      request.threadId,
      create(ui.ThreadUpdateSchema, {
        change: { case: lease.locked ? "lockedDesktopActivity" : "automationActivity", value: activity },
      }),
    );
  }
}

/** A finish can retire only the activity admitted on this live connection. */
export function finishLocalAutomation(core: GatewayCore, connection: WorkerConnection, callId: string): void {
  const lease = leases.get(connection)?.get(callId);

  // A completed call can no longer lease a login.
  if (lease) delete lease.admitted;

  if (!lease?.activity || !connection.isOpen || core.link.connections.get(connection.workerId) !== connection) return;
  const { threadId, value, expires } = lease.activity;
  delete lease.activity;

  if (lease.locked || expires <= Date.now()) return resetActivity(core, threadId, callId);

  core.hub.publishThread(
    threadId,
    create(ui.ThreadUpdateSchema, { change: { case: "automationActivityFinished", value } }),
  );
}

/**
 * A login lease needs the live, admitted Agent Browser call on this connection that names the login. The
 * worker cannot lease a login outside a browser action the owner's permissions allowed.
 */
export function loginAuthorized(
  core: GatewayCore,
  connection: WorkerConnection,
  request: { threadId: string; turnId: string },
  authorization: string,
  login: string,
): boolean {
  const lease = liveBrowser(core, connection, request, authorization);

  return !!lease?.admitted && LOGIN_TOOLS.has(lease.admitted.name) && lease.admitted.input["login"] === login;
}

function liveBrowser(
  core: GatewayCore,
  connection: WorkerConnection,
  request: { threadId: string; turnId: string },
  authorization: string,
) {
  const lease = leases.get(connection)?.get(authorization);

  if (
    !lease ||
    lease.connection !== connection ||
    lease.threadId !== request.threadId ||
    lease.turnId !== request.turnId ||
    lease.admitted?.tool !== AgentTool.BROWSER
  )
    return undefined;

  try {
    ensureLive(core, lease);

    return lease;
  } catch {
    return undefined;
  }
}

export function claimVaultLease(
  core: GatewayCore,
  connection: WorkerConnection,
  request: AgentToolCall,
  authorization: string,
  id: string,
) {
  const lease = liveBrowser(core, connection, request, authorization);

  if (!lease?.admitted || !lease.vaultGrantId || lease.vaultRequest || !request.callId) return undefined;
  const { name, input } = lease.admitted;
  const profile = name === "agent_browser_vault_fill";

  if (!profile && name !== "agent_browser_vault_sign_in" && name !== "agent_browser_vault_restore") return undefined;

  if (input[profile ? "profile" : "login"] !== id) return undefined;
  lease.vaultRequest = request.callId;

  const live = () =>
    liveBrowser(core, connection, request, authorization) === lease &&
    lease.vaultRequest === request.callId &&
    !request.cancelled;

  return { live, name, input, profile, grant: lease.vaultGrantId };
}
