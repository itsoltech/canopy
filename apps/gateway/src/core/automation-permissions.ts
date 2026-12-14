import { runDatabase } from "../database-runner.ts";
import { ownerModuleEnabled, moduleDisabledMessage } from "../store/module-access.ts";
import { createHash } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { AgentTool, AgentToolResultSchema, type AgentToolCall, type AgentToolResult, ui } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain/json";
import { DESKTOP_LOCKED_USE_CAPABILITY, LOCAL_AUTOMATION_COMPLETION_CAPABILITY } from "@canopy/domain/release/protocol";
import { coreRun } from "./core-broadcast.ts";
import { expirePermission, waitForAutomationApproval } from "./automation-approval.ts";
import { coreState } from "./core-context.ts";
import { AGENT_WORKER_ID, parseAutomationArguments } from "./agent-tools-validation.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import type { GatewayCore } from "./core.ts";
import { desktopBackgroundPrompt, LockedUseDisabled } from "./desktop-background.ts";
import { automationActivity } from "./automation-activity.ts";
import { readTurnPermissions } from "./turn-permission-state.ts";
import {
  rememberDesktopConsent,
  desktopScopeAllowed,
  desktopConsentContext,
  DESKTOP_BACKGROUND,
} from "../store/desktop-consent.ts";
import { getRemoteDevices } from "./remote-devices.ts";
import { isAdvisorReportOnly } from "../store/advisor-tool-policy.ts";
import {
  DESKTOP_ELEVATION_PERMISSION,
  desktopElevation,
  matchesDesktopElevation,
  type DesktopElevation,
  type ElevatedAction,
} from "../store/desktop-elevation.ts";

// Browser tools that enter a project login named by their `login` argument.
const LOGIN_TOOLS = new Set([
  "agent_browser_fill_login",
  "agent_browser_fill_one_time_code",
  "agent_browser_open_with_basic_auth",
]);

const MAX_LEASE_MS = 310_000;
const ELEVATION_MS = 5 * 60_000;

interface Authorization {
  readonly threadId: string;
  readonly turnId: string;
  cancelled: boolean;
  permissionId?: string;
  readonly signature: string;
  readonly expires: number;
  readonly connection: WorkerConnection;
  finished: boolean;
  /** The admitted Agent Browser call that may lease project logins (see loginAuthorized). */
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

function connectionLeases(core: GatewayCore, connection: WorkerConnection) {
  const existing = leases.get(connection);

  if (existing) return existing;
  const current = new Map<string, Authorization>();
  leases.set(connection, current);
  void connection.closed.then(() => {
    leases.delete(connection);
    // A replaced link can remain online in overview. Its in-flight calls can no longer report a finish.
    releaseLeases(core, current);
  });

  return current;
}

const refusal = (callId: string) =>
  create(AgentToolResultSchema, {
    callId,
    isError: true,
    content:
      "Automation action refused. Check the worker grant, active turn, permission mode and approval. Do not retry a declined action.",
  });

function ensureLive(core: GatewayCore, lease: Authorization): void {
  if (
    lease.cancelled ||
    lease.expires <= Date.now() ||
    !lease.connection.isOpen ||
    core.link.connections.get(lease.connection.workerId) !== lease.connection
  )
    throw new Error("Automation authorization is no longer live");
}

async function activeMode(core: GatewayCore, request: AgentToolCall, lease: Authorization) {
  ensureLive(core, lease);
  const { runtime, userId } = core[coreState].options;

  if (!(await runDatabase(runtime, ownerModuleEnabled(userId, "threads"))))
    throw new Error(moduleDisabledMessage("threads"));
  const thread = await coreRun(core, (store) => store.thread(request.threadId));
  const turn = await coreRun(core, (store) => store.runningTurn(request.threadId));

  if (
    thread.owner_user_id !== core[coreState].options.userId ||
    thread.worker_id !== lease.connection.workerId ||
    thread.archived_at ||
    thread.rewind_pending_id ||
    !turn ||
    turn.id !== request.turnId ||
    turn.rewind_id
  )
    throw new Error("Automation requires the worker's active owned turn");

  return isAdvisorReportOnly(turn) ? "READ_ONLY" : turn.permission_mode || thread.settings.permissionMode || "ASK";
}

function elevatedRequest(lease: Authorization, elevation: ElevatedAction): Authorization {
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

function publishActivity(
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
    if (activity.reportsCompletion)
      lease.activity = { threadId: request.threadId, value: activity, expires: Date.now() + MAX_LEASE_MS };
    core.hub.publishThread(
      request.threadId,
      create(ui.ThreadUpdateSchema, {
        change: { case: lease.locked ? "lockedDesktopActivity" : "automationActivity", value: activity },
      }),
    );
  }
}

async function execute(core: GatewayCore, request: AgentToolCall, lease: Authorization): Promise<AgentToolResult> {
  let allowed = false;

  try {
    const { args, label, input } = parseAutomationArguments(request.argumentsJson);
    const workerId = lease.connection.workerId;
    const elevation = desktopElevation(args, input);

    if (elevation?.kind === "end") {
      // Stopping cannot send input and must still work after an owner disables access.
      ensureLive(core, lease);
      const approval = elevatedRequest(lease, elevation);
      delete approval.elevation;

      return create(AgentToolResultSchema, { callId: request.callId, content: "allowed" });
    }

    lease.requiresDesktopConsent = elevation?.kind === "request" || args.name === DESKTOP_BACKGROUND;

    const background = args.name === DESKTOP_BACKGROUND ? desktopBackgroundPrompt(input) : undefined;

    if (
      background &&
      (args.tool !== AgentTool.DESKTOP ||
        lease.connection.hello.host?.os !== "darwin" ||
        !lease.connection.hello.capabilities.includes(DESKTOP_LOCKED_USE_CAPABILITY))
    )
      return refusal(request.callId);
    lease.locked = background?.input.locked === true;

    const check = async () => {
      const mode = await readTurnPermissions(
        core[coreState].options.runtime,
        request.threadId,
        request.turnId,
        async () => {
          const current = await activeMode(core, request, lease);

          if (lease.locked) {
            const grant = await core.agentTools.authorizeLockedUse(lease.connection);

            if (!grant) throw new LockedUseDisabled();

            if (lease.lockedGrant && lease.lockedGrant !== grant) throw new Error("Locked use grant changed");
            lease.lockedGrant = grant;
          } else await core.agentTools.authorizePreview(workerId, args.tool);

          return current;
        },
      );

      if (mode === "READ_ONLY") throw new Error("Read-only threads cannot control automation tools");

      if (args.tool === AgentTool.DEVICE && getRemoteDevices(core).isRouting(request.threadId))
        throw new Error("This thread is using a routed Device reservation");
      ensureLive(core, lease);

      if (elevation?.kind === "action" && elevatedRequest(lease, elevation).elevation?.scoped) return true;

      return mode === "FULL_AUTO" || mode === "FULL_ACCESS";
    };

    const automatic = await check();
    const prompt = elevation?.kind === "request" ? elevation : undefined;
    let grant: DesktopElevation | undefined;
    let remember = false;
    let approved = false;
    const { userId: owner, runtime } = core[coreState].options;
    const desktop = prompt ? await runDatabase(runtime, desktopConsentContext(owner, workerId, automatic)) : undefined;

    if (prompt || !automatic) {
      // Elevation IDs are single-use in the store. Other actions get a fresh independent decision ID.
      const permissionId = prompt ? request.callId.toLowerCase() : Bun.randomUUIDv7();

      const approval = await waitForAutomationApproval(
        core,
        request,
        {
          permissionId,
          ...(background ?? { toolName: `${label} · ${args.name}`, input }),
          ...(prompt &&
            desktop && {
              toolName: DESKTOP_ELEVATION_PERMISSION,
              description: prompt.description,
              desktop,
            }),
        },
        async () => {
          // Only expire an interaction we actually inserted, never a conflicting request.
          lease.permissionId = permissionId;
          await check();
        },
      );

      // An automatic mode never creates an owner decision that survives a downgrade.
      approved = !approval.automatic || desktopScopeAllowed(approval.scope);

      if (prompt) {
        if (!approval.answeredAt) throw new Error("Missing desktop approval time");
        const scoped = desktopScopeAllowed(approval.scope);
        remember = scoped && !approval.automatic;
        grant = { target: prompt.target, expires: approval.answeredAt + ELEVATION_MS, scoped };
      }
    }

    if (!(await check()) && !approved) throw new Error("Automation now requires permission");

    if (background) {
      if (lease.locked) publishActivity(core, request, lease, args.tool, args.name, {});
      allowed = true;

      return create(AgentToolResultSchema, {
        callId: request.callId,
        content: lease.locked ? "desktop-background-locked-approved-v1" : "desktop-background-approved-v1",
      });
    }

    if (grant && grant.expires <= Date.now()) throw new Error("Desktop elevation expired");

    if (remember && desktop) {
      await core[coreState].actions.transaction(async () => {
        await core[coreState].actions.run(rememberDesktopConsent(desktop, request));
        ensureLive(core, lease);
      });
      ensureLive(core, lease);
    }

    publishActivity(core, request, lease, args.tool, args.name, input);

    if (grant) lease.elevation = grant;

    allowed = true;
    lease.admitted = { tool: args.tool, name: args.name, input };

    return create(AgentToolResultSchema, {
      callId: request.callId,
      content: grant ? "desktop-elevation-approved-v1" : "allowed",
    });
  } catch (error) {
    if (error instanceof LockedUseDisabled)
      return create(AgentToolResultSchema, { callId: request.callId, isError: true, content: error.message });

    return refusal(request.callId);
  } finally {
    try {
      if (!allowed) await expirePermission(core, request, lease);
    } finally {
      lease.finished = true;
    }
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

/** Internal bridge authorization: current grants and one live call, never listed as a model tool. */
export async function authorizeLocalAutomation(
  core: GatewayCore,
  request: AgentToolCall,
  connection: WorkerConnection,
): Promise<AgentToolResult> {
  try {
    const now = Date.now();
    const expires = request.expiresAt ? timestampDate(request.expiresAt).getTime() : 0;

    if (
      request.botId ||
      request.connectorAccountId ||
      request.argumentsJson.length > 100_000 ||
      ![request.callId, request.threadId, request.turnId].every((id) => AGENT_WORKER_ID.test(id)) ||
      !Number.isFinite(expires) ||
      (!request.cancelled && expires <= now) ||
      expires > now + MAX_LEASE_MS
    )
      return refusal(request.callId);
    const workerId = connection.workerId;

    if (!connection.isOpen || core.link.connections.get(workerId) !== connection) return refusal(request.callId);
    const current = connectionLeases(core, connection);

    releaseLeases(core, current, now);

    const signature = createHash("sha256")
      .update(
        JSON.stringify([workerId, request.threadId, request.turnId, request.itemId, request.argumentsJson, expires]),
      )
      .digest("hex");

    const known = current.get(request.callId);

    if (known) {
      if (known.signature !== signature || known.connection !== connection) return refusal(request.callId);

      if (request.cancelled) {
        known.cancelled = true;
        // Authorization may already have published its start while the grant was traveling to the worker.
        finishLocalAutomation(core, connection, request.callId);
        await expirePermission(core, request, known);

        return refusal(request.callId);
      }

      return refusal(request.callId);
    }

    if (request.cancelled || current.size >= 1024) return refusal(request.callId);

    const lease: Authorization = {
      signature,
      expires,
      connection,
      threadId: request.threadId,
      turnId: request.turnId,
      cancelled: false,
      finished: false,
    };

    current.set(request.callId, lease);

    return await execute(core, request, lease);
  } catch {
    return refusal(request.callId);
  }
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
  const lease = leases.get(connection)?.get(authorization);

  if (!lease?.admitted || lease.connection !== connection) return false;

  try {
    ensureLive(core, lease);
  } catch {
    // A lease that is no longer live cannot admit the action.
    return false;
  }

  return (
    lease.threadId === request.threadId &&
    lease.turnId === request.turnId &&
    lease.admitted.tool === AgentTool.BROWSER &&
    LOGIN_TOOLS.has(lease.admitted.name) &&
    lease.admitted.input["login"] === login
  );
}
