import { isSqlite } from "../store/storage-sql.ts";
import type { AgentToolCall } from "@canopy/contracts";
import { timestampFromMs, timestampMs } from "@bufbuild/protobuf/wkt";
import { isRoutableDevice, validDeviceId } from "@canopy/domain/device-inventory";
import { REMOTE_DEVICE_CAPABILITY, REMOTE_DESKTOP_CAPABILITY } from "@canopy/domain/release/protocol";
import { SqlClient } from "effect/sql";
import { ownerModule } from "../store/module-access.ts";
import { advisorReportOnlyWhere } from "../store/advisor-tool-policy.ts";
import { AGENT_WORKER_ID } from "../core/agent-tools-validation.ts";
import { coreState } from "../core/core-context.ts";
import { coreRun } from "../core/core-broadcast.ts";
import { corePublishInteraction } from "../core/core-interactions.ts";
import {
  deviceGrantKey,
  toolEnabled,
  deviceSharingProjectAccess,
  initialDeviceRevision,
} from "../store/device-sharing.ts";
import { readTurnPermissions } from "../core/turn-permission-state.ts";
import { waitForAutomationApproval } from "../core/automation-permissions.ts";
import type { GatewayCore } from "../core/core.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import type { DeviceChoice } from "./catalog.ts";
import { DeviceRefusal } from "./errors.ts";

export { DeviceRefusal } from "./errors.ts";

export function currentLink(
  core: GatewayCore,
  worker?: WorkerConnection,
  capability = REMOTE_DEVICE_CAPABILITY,
): worker is WorkerConnection {
  return Boolean(
    worker?.isOpen &&
    worker.hello.capabilities.includes(capability) &&
    core.link.connections.get(worker.workerId) === worker,
  );
}

export interface DeviceScope {
  readonly threadId: string;
  readonly projectId: string | null;
  readonly source: WorkerConnection;
  readonly moduleRevision: string;
}

interface ScopeRow {
  worker_id: string;
  epoch: string;
  project_id: string | null;
  revision: string;
  mode: string;
}

interface TargetGrant {
  choice: DeviceChoice;
  epoch: bigint;
}

/** The surrounding query binds t, p and w to the owned thread, project and originating worker. */
function targetGrant(sql: SqlClient.SqlClient, target: TargetGrant, instanceId: string) {
  const { host, device } = target.choice;

  return sql`AND EXISTS (
    SELECT 1 FROM workers d JOIN worker_connections dl ON dl.worker_id=d.id
    WHERE d.id=${host.workerId} AND d.owner_user_id=t.owner_user_id
      AND d.archived_at IS NULL AND d.revoked_at IS NULL
      AND dl.instance_id=${instanceId} AND dl.epoch=${target.epoch}
      AND CAST(d.capabilities->'remoteDevice' AS TEXT)='true'
      AND ${toolEnabled(sql, sql`d.capabilities`, deviceGrantKey)}
      AND coalesce(d.capabilities->>'deviceGrantRevision', ${initialDeviceRevision})=${host.revision}
      AND (d.id=w.id OR (
        ${deviceSharingProjectAccess(sql, sql`d.capabilities->'deviceSharing'`)}
        AND (${device.kind !== "device"} OR ${
          isSqlite(sql)
            ? sql`EXISTS (SELECT 1 FROM json_each(d.capabilities,'$.deviceSharing.physicalDeviceIds') physical
          WHERE physical.type='text' AND physical.value=${device.id})`
            : sql`d.capabilities->'deviceSharing'->'physicalDeviceIds' ? ${device.id}::text`
        })
      )))`;
}

async function readAutomationScope(
  core: GatewayCore,
  threadId: string,
  turnId: string,
  expected?: WorkerConnection,
  target?: TargetGrant,
  publishing = false,
  capability = REMOTE_DEVICE_CAPABILITY,
): Promise<DeviceScope & { mode: string }> {
  if (!AGENT_WORKER_ID.test(threadId) || (turnId && !AGENT_WORKER_ID.test(turnId)))
    throw new DeviceRefusal("Invalid Device call scope.");
  const { options, actions } = core[coreState];
  const sourceEpoch = expected?.registrationEpoch;

  if (expected && (!currentLink(core, expected, capability) || sourceEpoch === undefined))
    throw new DeviceRefusal("The thread's Device connection changed.");

  const read = () =>
    actions.run(
      SqlClient.SqlClient.use(
        (sql) => sql<ScopeRow>`
    SELECT t.worker_id, CAST(l.epoch AS TEXT) AS epoch, CASE WHEN p.kind='project' THEN p.id END AS project_id,
      coalesce((SELECT settings->>'threadsDisabledVersion' FROM user_settings WHERE user_id=t.owner_user_id),'0') AS revision,
      CASE WHEN ${advisorReportOnlyWhere(sql)} THEN 'READ_ONLY'
           ELSE coalesce(nullif(u.permission_mode,''),nullif(t.settings->>'permissionMode',''),'ASK') END AS mode
    FROM threads t JOIN projects p ON p.id=t.project_id AND p.owner_user_id=t.owner_user_id
    JOIN workers w ON w.id=t.worker_id AND w.owner_user_id=t.owner_user_id
    JOIN worker_connections l ON l.worker_id=w.id AND l.instance_id=${options.instanceId}
    LEFT JOIN turns u ON u.thread_id=t.id AND u.id=${turnId || null} AND u.status='running' AND u.rewind_id IS NULL
    WHERE t.id=${threadId} AND t.owner_user_id=${options.userId} AND t.runtime='worker'
      AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.rewind_pending_id IS NULL
      AND t.transfer_pending_id IS NULL AND t.moved_to IS NULL AND p.archived_at IS NULL AND NOT p.config_deleted
      AND w.revoked_at IS NULL AND w.archived_at IS NULL AND (${!turnId} OR u.id IS NOT NULL)
      AND ${ownerModule(sql, options.userId, "threads")}
      ${expected && sourceEpoch !== undefined ? sql`AND w.id=${expected.workerId} AND l.epoch=${sourceEpoch}` : sql``}
      ${target ? targetGrant(sql, target, options.instanceId) : sql``}`,
      ),
    );

  const [row] = turnId
    ? await readTurnPermissions(options.runtime, threadId, turnId, read, publishing ? "reject" : "wait")
    : await read();

  const source = row && core.link.connections.get(row.worker_id);

  if (
    !row ||
    !currentLink(core, source, capability) ||
    source.registrationEpoch?.toString() !== row.epoch ||
    (expected && expected !== source)
  )
    throw new DeviceRefusal("The thread or its Device connection is no longer available.");

  if (turnId && row.mode === "READ_ONLY") throw new DeviceRefusal("Read-only turns cannot use Agent Device.");

  return { source, threadId, projectId: row.project_id, moduleRevision: row.revision, mode: row.mode };
}

/** Source ownership and placement are checked against the database epoch, including cross-gateway replacements. */
export function readScope(core: GatewayCore, threadId: string, turnId = "", expected?: WorkerConnection) {
  return readAutomationScope(core, threadId, turnId, expected);
}

export function readDesktopScope(
  core: GatewayCore,
  call: AgentToolCall,
  source: WorkerConnection,
  publishing: boolean,
) {
  return readAutomationScope(
    core,
    call.threadId,
    call.turnId,
    source,
    undefined,
    publishing,
    REMOTE_DESKTOP_CAPABILITY,
  );
}

function checkedMode(scope: DeviceScope, current: DeviceScope & { mode: string }) {
  if (current.projectId !== scope.projectId || current.moduleRevision !== scope.moduleRevision)
    throw new DeviceRefusal("Device access changed. Select the device again.");

  return current.mode;
}

export async function checkScope(core: GatewayCore, scope: DeviceScope, turnId = "", publishing = false) {
  return checkedMode(
    scope,
    await readAutomationScope(core, scope.threadId, turnId, scope.source, undefined, publishing),
  );
}

/** Reauthorize a pinned target for native calls, transfer frames and Preview without rebuilding the device catalog. */
export async function checkDeviceTarget(
  core: GatewayCore,
  scope: DeviceScope,
  choice: DeviceChoice,
  turnId = "",
  publishing = false,
): Promise<string> {
  const { host, device } = choice;
  const target = host.worker;
  const epoch = target.registrationEpoch;
  const local = scope.source === target;

  const live = () =>
    currentLink(core, scope.source) &&
    currentLink(core, target) &&
    epoch === target.registrationEpoch &&
    core.agentTools.inventories.pinned(target);

  if (
    !live() ||
    epoch === undefined ||
    host.workerId !== target.workerId ||
    host.local !== local ||
    !isRoutableDevice(device, local) ||
    !validDeviceId(device.id)
  )
    throw new DeviceRefusal("The selected Device target or its connection is unavailable.");

  const current = await readAutomationScope(core, scope.threadId, turnId, scope.source, { choice, epoch }, publishing);

  if (!live()) throw new DeviceRefusal("The selected worker's Device connection changed.");

  return checkedMode(scope, current);
}

const automatic = (mode: string) => mode === "FULL_AUTO" || mode === "FULL_ACCESS";

/** Return a reauthorization closure for transfer and final dispatch, scoped to this exact target and prompt. */
export async function approve(
  core: GatewayCore,
  request: AgentToolCall,
  name: string,
  input: Record<string, string>,
  check: (publishing?: boolean) => Promise<string>,
) {
  let approved = false;

  if (!automatic(await check())) {
    const permissionId = crypto.randomUUID();
    const approvalDeadline = Math.min(request.expiresAt ? timestampMs(request.expiresAt) : 0, Date.now() + 300_000);

    const checkApproval = async () => {
      await check();

      if (Date.now() >= approvalDeadline) throw new DeviceRefusal("The Device approval expired.");
    };

    try {
      await waitForAutomationApproval(
        core,
        { ...request, expiresAt: timestampFromMs(approvalDeadline) },
        { permissionId, toolName: `agent-device · ${name}`, input },
        checkApproval,
      );
      await checkApproval();
      approved = true;
    } catch {
      const expired = await coreRun(core, (store) => store.expireInteraction(permissionId, request.threadId));

      if (expired) await corePublishInteraction(core, expired);
      throw new DeviceRefusal(
        "The Device action was declined, expired or lost access. Check its status before proceeding.",
      );
    }
  }

  const authorize = async (publishing = false) => {
    const mode = await check(publishing);

    if (!approved && !automatic(mode)) throw new DeviceRefusal("The current Device action requires a new approval.");
  };

  await authorize();

  return authorize;
}

export async function auditDevice(
  core: GatewayCore,
  scope: DeviceScope,
  request: AgentToolCall,
  name: string,
  executorId: string,
  outcome: "admitted" | "failed" | "completed" | "uncertain",
) {
  const { actions, options } = core[coreState];

  const details = JSON.stringify({
    turnId: request.turnId,
    callId: request.callId,
    sourceWorkerId: scope.source.workerId,
    executorWorkerId: executorId,
    tool: name,
    outcome,
  });

  await actions.run(
    SqlClient.SqlClient.use(
      (sql) => sql`INSERT INTO audit_log(id,actor_user_id,action,target_type,target_id,details)
    VALUES (${Bun.randomUUIDv7()},${options.userId},'device.route','thread',${scope.threadId},${details})`,
    ),
  );
}
