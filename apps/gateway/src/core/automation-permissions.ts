import { requireLinkedBotDesktop } from "../computers/bot-desktop.ts";
import { requireLocalBotDesktop } from "../bots/desktop-approval.ts";
import { isStoppedDelegation } from "../store/delegation-stop.ts";
import { runDatabase } from "../database-runner.ts";
import { ownerModuleEnabled, moduleDisabledMessage } from "../store/module-access.ts";
import { createHash } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import {
  AgentTool,
  AgentToolResultSchema,
  type AgentToolCall,
  type AgentToolResult,
  InteractionKind,
  InteractionRequestSchema,
} from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain/json";
import { AGENT_BROWSER_RESUME_CAPABILITY, DESKTOP_LOCKED_USE_CAPABILITY } from "@canopy/domain/release/protocol";
import { browserMaskKey } from "./browser-mask-key.ts";
import { coreRun } from "./core-broadcast.ts";
import { corePublishInteraction } from "./core-interactions.ts";
import { allowFullAccessPermission } from "./live-turn-permissions.ts";
import {
  connectionLeases,
  elevatedRequest,
  ensureLive,
  finishLocalAutomation,
  MAX_LEASE_MS,
  publishActivity,
  type Authorization,
} from "./automation-leases.ts";
import { coreState } from "./core-context.ts";
import { AGENT_WORKER_ID, parseAutomationArguments } from "./agent-tools-validation.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import type { GatewayCore } from "./core.ts";
import { desktopBackgroundPrompt, LockedUseDisabled } from "../store/desktop-background.ts";
import { readTurnPermissions } from "./turn-permission-state.ts";
import {
  type DesktopConsentContext,
  rememberDesktopConsent,
  desktopScopeAllowed,
  desktopConsentContext,
  DESKTOP_BACKGROUND,
} from "../store/desktop-consent.ts";
import { getRemoteDevices } from "./remote-devices.ts";
import { isAdvisorReportOnly } from "../store/advisor-tool-policy.ts";
import { DESKTOP_ELEVATION_PERMISSION, desktopElevation, type DesktopElevation } from "../store/desktop-elevation.ts";

const ELEVATION_MS = 5 * 60_000;

const refusal = (callId: string) =>
  create(AgentToolResultSchema, {
    callId,
    isError: true,
    content:
      "Automation action refused. Check the worker grant, active turn, permission mode and approval. Do not retry a declined action.",
  });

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
    turn.rewind_id ||
    (await runDatabase(runtime, isStoppedDelegation(request.threadId, request.turnId)))
  )
    throw new Error("Automation requires the worker's active owned turn");

  const { args, input } = parseAutomationArguments(request.argumentsJson);

  if (turn.input.desktopTask && args.tool !== AgentTool.DESKTOP)
    throw new Error("This desktop task requires Agent Desktop.");

  if (args.tool === AgentTool.DESKTOP) {
    const target = [userId, thread.worker_id, request.threadId, turn.id] as const;
    await runDatabase(runtime, requireLocalBotDesktop(...target));
    await runDatabase(runtime, requireLinkedBotDesktop(...target));
  }

  const id = thread.settings.vaultGrantId;

  if (id || args.name.startsWith("agent_browser_vault_")) {
    if (!id || !thread.settings.browserOnly || args.tool !== AgentTool.BROWSER)
      throw new Error("Missing browser grant");
    await core.bots.run((store) =>
      store.checkVaultBrowser(
        { owner: userId, worker: lease.connection.workerId, thread: request.threadId, turn: turn.id, id },
        args.name,
        input,
      ),
    );
    lease.vaultGrantId = id;
  }

  return isAdvisorReportOnly(turn) ? "READ_ONLY" : turn.permission_mode || thread.settings.permissionMode || "ASK";
}

function snapshotMaskKey(core: GatewayCore, lease: Authorization) {
  const { admitted, connection, threadId } = lease;

  if (
    admitted?.tool !== AgentTool.BROWSER ||
    admitted.name !== "agent_browser_snapshot" ||
    admitted.input["session"] !== threadId ||
    !connection.hello.capabilities.includes(AGENT_BROWSER_RESUME_CAPABILITY)
  )
    return;

  return browserMaskKey(core[coreState].options, connection.workerId, threadId);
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
      browserMaskKey: snapshotMaskKey(core, lease),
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
    const current = connectionLeases(core, connection, now);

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

export async function expirePermission(
  core: GatewayCore,
  request: AgentToolCall,
  lease: { permissionId?: string },
): Promise<void> {
  const permissionId = lease.permissionId;

  if (!permissionId) return;
  const expired = await coreRun(core, (store) => store.expireInteraction(permissionId, request.threadId));

  if (expired) await corePublishInteraction(core, expired);
}

/** A fresh interaction binds one action to its thread, turn and previously inspected grant. */
export async function waitForAutomationApproval(
  core: GatewayCore,
  request: AgentToolCall,
  prompt: {
    toolName: string;
    input: JsonObject;
    permissionId: string;
    description?: string;
    desktop?: DesktopConsentContext;
  },
  check: () => Promise<void>,
) {
  const interaction = await coreRun(core, (store) =>
    store.recordInteraction(
      create(InteractionRequestSchema, {
        requestId: prompt.permissionId,
        threadId: request.threadId,
        turnId: request.turnId,
        itemId: request.itemId,
        kind: InteractionKind.PERMISSION,
        toolName: prompt.toolName,
        requestJson: JSON.stringify({
          description: prompt.description ?? "Allow this automation action?",
          input: prompt.input,
          ...(prompt.desktop && { desktopInputScopes: true }),
        }),
        expiresAt: request.expiresAt,
      }),
      undefined,
      prompt.desktop,
    ),
  );

  await check();
  await corePublishInteraction(core, interaction);

  if (interaction.status === "pending") {
    await allowFullAccessPermission(core, interaction, true);
    await core.bus.onInteraction(interaction);
  }

  for (;;) {
    await check();
    await allowFullAccessPermission(core, interaction, true);
    const answer = await coreRun(core, (store) => store.interactionAnswer(interaction.requestId));

    if (answer) {
      if (!answer.answer.allow || answer.answer.cancelled) throw new Error("The automation action was declined");

      return {
        answeredAt: answer.answeredAt,
        scope: answer.answer.desktopInputScope,
        automatic: answer.automatic === true,
      };
    }

    await Bun.sleep(100);
  }
}
