import { saveLockedUse } from "../store/desktop-consent.ts";
import { saveWorkerToolReport } from "../store/agent-tool-reports.ts";
import type { StoreDatabase } from "../store/transaction.ts";
import { create, toJson } from "@bufbuild/protobuf";
import {
  AgentTool,
  AgentToolsReportSchema,
  ui,
  type AgentToolProgress,
  type AgentToolsReport,
} from "@canopy/contracts";
import { DEVICE_INVENTORY_PROBE_MS, isShareablePhysicalDevice } from "@canopy/domain/device-inventory";
import { agentToolVersionMatches, managedAgentTool } from "@canopy/domain/release/agent-tools";
import type { CliUpdateChecks } from "./cli-update-checks.ts";
import { AGENT_TOOL_UPDATES_CAPABILITY, REMOTE_DEVICE_CAPABILITY } from "@canopy/domain/release/protocol";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import type { WorkerConnection, WorkerLink } from "../worker-link/index.ts";
import type { GatewayCore } from "./core.ts";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";
import {
  AGENT_TOOLS as TOOLS,
  AGENT_WORKER_ID as UUID,
  agentToolWorkerId as workerId,
  validateAgentTool as validateTool,
  validateAgentToolInstall,
  agentToolUpgradeOnly,
  validateAgentToolOperation as validateOperation,
} from "./agent-tools-validation.ts";
import { DeviceInventories, withoutDeviceInventory } from "../device-inventories.ts";
import { saveDeviceSharing, saveToolEnabled } from "../store/device-sharing.ts";
import { sharingChanged, validDeviceSharing } from "./device-sharing-store.ts";

import { agentToolRows, agentToolView, type AgentToolRow } from "./agent-tool-rows.ts";

export const AGENT_TOOL_LOG_LINES = 200;

const MAX_TEXT = 512 * 1024;
const MAX_IMAGE = 4 * 1024 * 1024;

const deviceAvailable = (info: AgentToolsReport["tools"][number] | undefined) =>
  Boolean(info && agentToolVersionMatches(info) && info.install?.state !== "running");

export interface AgentToolsOptions {
  readonly run: <A, E>(effect: Effect.Effect<A, E, StoreDatabase>) => Promise<A>;
  readonly userId: string;
  readonly instanceId: string;
  readonly checks: CliUpdateChecks;
  readonly link: WorkerLink;
  readonly changed: (workerId: string) => Promise<void>;
  readonly desktopRevoked: (workerId: string, lockedOnly?: boolean) => void;
  readonly deviceGrantChanged: (workerId: string) => void;
}

export class AgentTools {
  readonly inventories = new DeviceInventories();
  readonly #options: AgentToolsOptions;
  readonly #logs = new Map<string, string[]>();
  readonly #accessChanges = new Map<string, symbol>();

  constructor(options: AgentToolsOptions) {
    this.#options = options;
  }

  #run<A, E>(effect: Effect.Effect<A, E, StoreDatabase>): Promise<A> {
    return this.#options.run(effect.pipe(queryFamily("workers.store"), queryRpc));
  }

  #connection(id: string) {
    const connection = this.#options.link.connections.get(id);

    if (!connection?.isOpen) throw new ConnectError("the worker is offline", Code.Unavailable);

    if (!connection.hello.capabilities.includes("agent_tools_v1"))
      throw new ConnectError("update this worker to use automation tools", Code.FailedPrecondition);

    return connection;
  }

  #supported(id: string): boolean {
    const connection = this.#options.link.connections.get(id);

    return Boolean(connection?.isOpen && connection.hello.capabilities.includes("agent_tools_v1"));
  }

  async report(connection: WorkerConnection, report: AgentToolsReport): Promise<void> {
    const { workerId: id, registrationEpoch } = connection;

    if (
      registrationEpoch === undefined ||
      connection !== this.#options.link.connections.get(id) ||
      !this.#supported(id) ||
      report.tools.length > TOOLS.size
    )
      return;

    if (
      report.tools.some((tool) => !TOOLS.has(tool.tool)) ||
      new Set(report.tools.map((tool) => tool.tool)).size !== report.tools.length
    )
      return;
    const status = create(AgentToolsReportSchema, { ...report, tools: report.tools.map(withoutDeviceInventory) });
    const json = JSON.stringify(toJson(AgentToolsReportSchema, status));

    if (Buffer.byteLength(json) > 64 * 1024) return;
    const userId = this.#options.userId;
    const instance = this.#options.instanceId;

    const rows = await this.#run(saveWorkerToolReport(id, userId, instance, registrationEpoch, json));

    if (rows.length && connection === this.#options.link.connections.get(id) && connection.isOpen) {
      const device = report.tools.find((tool) => tool.tool === AgentTool.DEVICE);
      this.inventories.report(connection, deviceAvailable(device), device?.deviceInventory);
      await this.#options.changed(id);
    }
  }

  async progress(id: string, progress: AgentToolProgress): Promise<void> {
    if (!UUID.test(id) || !this.#supported(id) || !TOOLS.has(progress.tool)) return;
    const row = (await this.#rows([id])).get(id);
    const install = row?.report?.tools.find((tool) => tool.tool === progress.tool)?.install;

    if (!install || install.state !== "running" || install.installId !== progress.installId) return;
    const key = `${id}/${progress.tool}`;
    const lines = progress.lines.slice(-AGENT_TOOL_LOG_LINES).map((line) => line.slice(0, 1024));
    this.#logs.set(key, [...(this.#logs.get(key) ?? []), ...lines].slice(-AGENT_TOOL_LOG_LINES));
    await this.#options.changed(id);
  }

  #rows(ids?: readonly string[]) {
    return this.#run(agentToolRows(this.#options.userId, ids));
  }

  async #owned(id: string): Promise<AgentToolRow> {
    const row = (await this.#rows([id])).get(id);

    if (!row) throw new ConnectError("worker not found", Code.NotFound);

    return row;
  }

  async decorate(workers: ui.Worker[]): Promise<void> {
    const rows = await this.#rows(workers.flatMap((worker) => (UUID.test(worker.id) ? [worker.id] : [])));

    for (const worker of workers) {
      const row = rows.get(worker.id);

      if (row?.report)
        worker.agentTools = row.report.tools.flatMap((tool) =>
          TOOLS.has(tool.tool) ? [this.#view(worker, row, tool)] : [],
        );
    }
  }

  /** Device MCP can acquire a target before doctor is ready; every tool needs the owner's grant. */
  async readyTools(id: string): Promise<AgentTool[]> {
    if (!UUID.test(id) || !this.#supported(id)) return [];
    const row = (await this.#rows([id])).get(id);

    return (
      row?.report?.tools.flatMap((tool) =>
        TOOLS.has(tool.tool) &&
        row.enabled[String(tool.tool)] &&
        tool.installed &&
        (tool.tool === AgentTool.DEVICE ? deviceAvailable(tool) : tool.ready)
          ? [tool.tool]
          : [],
      ) ?? []
    );
  }

  async authorize(id: string, tool: AgentTool): Promise<void> {
    const row = await this.#owned(workerId(id));
    validateTool(tool);
    this.#connection(row.id);
    this.#authorize(row, tool);
  }

  async authorizeLockedUse(connection: WorkerConnection) {
    const row = await this.#owned(connection.workerId);
    this.#authorize(row, AgentTool.DESKTOP);

    if (
      row.lockedGrant === null ||
      row.instance !== this.#options.instanceId ||
      connection.registrationEpoch?.toString() !== row.epoch ||
      this.#connection(row.id) !== connection
    )
      throw new ConnectError("Reconnect this Mac to use Agent Desktop.", Code.FailedPrecondition);

    return row.lockedGrant;
  }

  /** Device discovery needs a pinned binary before a target can make doctor ready. */
  async authorizePreview(id: string, tool: AgentTool): Promise<void> {
    if (tool !== AgentTool.DEVICE) return this.authorize(id, tool);
    const row = await this.#owned(workerId(id));
    const link = this.#connection(row.id);

    // Rotation or registration on another gateway can leave this instance's old socket open.
    if (row.instance !== this.#options.instanceId || link.registrationEpoch?.toString() !== row.epoch)
      throw new ConnectError("The device worker connection changed. Reconnect the worker and retry.", Code.Unavailable);

    if (!row.enabled[String(tool)])
      throw new ConnectError("enable this automation tool on the worker first", Code.PermissionDenied);
    const info = row.report?.tools.find((item) => item.tool === tool);

    if (!deviceAvailable(info))
      throw new ConnectError(
        "install the pinned agent-device version before opening its preview",
        Code.FailedPrecondition,
      );
  }

  #authorize(row: AgentToolRow, tool: AgentTool) {
    if (!row.enabled[String(tool)])
      throw new ConnectError("enable this automation tool on the worker first", Code.PermissionDenied);
    const info = row.report?.tools.find((item) => item.tool === tool);

    if (!info?.installed || !info.ready)
      throw new ConnectError("automation tool is not ready", Code.FailedPrecondition);

    return info;
  }

  #view(worker: ui.Worker, row: AgentToolRow, tool: AgentToolsReport["tools"][number]): ui.WorkerAgentTool {
    const connection = this.#options.link.connections.get(worker.id);

    if (
      tool.tool === AgentTool.DEVICE &&
      connection &&
      connection.registrationEpoch?.toString() === row.epoch &&
      row.instance === this.#options.instanceId
    )
      tool.deviceInventory = this.inventories.cached(connection);

    const updates = !connection?.isOpen || connection.hello.capabilities.includes(AGENT_TOOL_UPDATES_CAPABILITY);

    return agentToolView(
      row,
      tool,
      worker.online,
      this.#supported(worker.id),
      this.#logs.get(`${worker.id}/${tool.tool}`) ?? [],
      updates && managedAgentTool(tool) ? this.#options.checks.agentTool(worker.id, tool.tool) : undefined,
    );
  }

  async setEnabled(request: ui.SetAgentToolEnabledRequest): Promise<ui.WorkerOperationResponse> {
    const row = await this.#owned(workerId(request.workerId));
    validateTool(request.tool);

    if (request.allowLockedUse !== undefined) {
      if (request.tool !== AgentTool.DESKTOP || request.deviceSharing || request.expectedRevision !== undefined)
        throw new ConnectError("Choose only the locked use setting for Agent Desktop.", Code.InvalidArgument);

      if (request.allowLockedUse) this.#connection(row.id);
      const { userId, instanceId } = this.#options;
      const updated = await this.#run(saveLockedUse(userId, row.id, instanceId, row.epoch, request.allowLockedUse));

      if (!updated.length)
        throw new ConnectError("Check Agent Desktop access on this Mac and try again.", Code.FailedPrecondition);

      if (!request.allowLockedUse) this.#options.desktopRevoked(row.id, true);
      await this.#options.changed(row.id);

      return create(ui.WorkerOperationResponseSchema);
    }

    if (request.deviceSharing) return this.#setSharing(row, request);

    if (request.expectedRevision !== undefined)
      throw new ConnectError("A sharing revision requires device sharing settings", Code.InvalidArgument);
    const key = `${row.id}/${request.tool}`;
    const change = Symbol();
    this.#accessChanges.set(key, change);

    try {
      if (request.enabled) await this.#prepare(row, request.tool);

      if (this.#accessChanges.get(key) === change) await this.#setEnabled(row.id, request);
    } finally {
      if (this.#accessChanges.get(key) === change) this.#accessChanges.delete(key);
    }

    return create(ui.WorkerOperationResponseSchema);
  }

  async #setSharing(row: AgentToolRow, request: ui.SetAgentToolEnabledRequest) {
    if (request.tool !== AgentTool.DEVICE || !request.deviceSharing)
      throw new ConnectError("Device sharing requires the Device tool", Code.InvalidArgument);
    const policy = validDeviceSharing(request.deviceSharing);
    const connection = this.#options.link.connections.get(row.id);

    if (connection && policy.physicalDeviceIds.some((id) => !row.sharing.physicalDeviceIds.includes(id)))
      await this.inventories.refresh(connection);

    const result = await this.#run(
      saveDeviceSharing({
        owner: this.#options.userId,
        workerId: row.id,
        policy,
        expected: request.expectedRevision,
        observedPhysical: (host) => {
          const eligible =
            connection &&
            connection === this.#options.link.connections.get(row.id) &&
            connection.registrationEpoch?.toString() === host.epoch &&
            this.#options.instanceId === host.instance;

          return new Set(
            (eligible ? this.inventories.cached(connection)?.devices : [])
              ?.filter(isShareablePhysicalDevice)
              .map((device) => device.id),
          );
        },
      }),
    );

    if (sharingChanged(result)) {
      this.#options.deviceGrantChanged(row.id);
      await this.#options.changed(row.id);
    }

    return create(ui.WorkerOperationResponseSchema);
  }

  async #setEnabled(id: string, request: ui.SetAgentToolEnabledRequest): Promise<void> {
    const result = await this.#run(saveToolEnabled(this.#options.userId, id, request.tool, request.enabled));

    if (sharingChanged(result) && request.tool === AgentTool.DEVICE) this.#options.deviceGrantChanged(id);

    if (!request.enabled && request.tool === AgentTool.DESKTOP) this.#options.desktopRevoked(id);
    // Repeating an access request also retries worker status publication and any due workspace-origin refresh.
    await this.#options.changed(id);
  }

  async #prepare(row: AgentToolRow, tool: AgentTool): Promise<void> {
    this.#connection(row.id);
    const info = row.report?.tools.find((item) => item.tool === tool);

    if (!info) throw new ConnectError("the worker has not reported automation tools yet", Code.FailedPrecondition);

    if (info.install?.state === "running") return;

    // Local OS permissions and device SDKs need user setup, rather than reinstalling a pinned binary.
    if (agentToolVersionMatches(info) && (info.ready || tool !== AgentTool.BROWSER)) return;
    await this.#install(
      row,
      create(ui.InstallAgentToolRequestSchema, {
        workerId: row.id,
        tool,
        installRuntime: tool === AgentTool.BROWSER,
      }),
      true,
    );
  }

  async install(request: ui.InstallAgentToolRequest): Promise<ui.InstallAgentToolResponse> {
    const row = await this.#owned(workerId(request.workerId));
    validateAgentToolInstall(request);
    await this.#install(row, request, false);

    return create(ui.InstallAgentToolResponseSchema, { started: [row.id] });
  }

  async #install(row: AgentToolRow, request: ui.InstallAgentToolRequest, enabling: boolean): Promise<void> {
    const connection = this.#connection(row.id);
    const tool = row.report?.tools.find((item) => item.tool === request.tool);

    if (!tool) throw new ConnectError("the worker has not reported automation tools yet", Code.FailedPrecondition);

    if (tool.install?.state === "running" && enabling) return;

    if (tool.install?.state === "running")
      throw new ConnectError("this tool is already being installed", Code.FailedPrecondition);

    if (!tool.installable)
      throw new ConnectError(tool.detail || "this tool cannot be installed here", Code.FailedPrecondition);

    const latest = this.#options.checks.agentTool(row.id, request.tool);
    const upgradeOnly = agentToolUpgradeOnly(request.version, tool, latest, connection.hello.capabilities);

    const result = await connection.sendCommand(
      {
        case: "installAgentTool",
        value: {
          tool: request.tool,
          version: request.version,
          upgradeOnly,
          installId: Bun.randomUUIDv7(),
          installRuntime: request.installRuntime,
        },
      },
      15_000,
    );

    // A report can lag a concurrent install command; the worker remains the installation lock.
    if (!result.ok && enabling && result.errorCode === "AGENT_TOOL_INSTALL_RUNNING") return;

    if (!result.ok)
      throw new ConnectError(
        result.errorMessage || result.errorCode || "the install did not start",
        Code.FailedPrecondition,
      );
    this.#logs.delete(`${row.id}/${request.tool}`);
  }

  async refresh(request: ui.RefreshAgentToolsRequest): Promise<ui.RefreshAgentToolsResponse> {
    const rows = request.workerId
      ? [await this.#owned(workerId(request.workerId))]
      : [...(await this.#rows()).values()];

    const skipped: string[] = [];
    const managed = new Set<string>();

    for (let offset = 0; offset < rows.length; offset += 4) {
      await Promise.all(
        rows.slice(offset, offset + 4).map(async (row) => {
          try {
            const connection = this.#connection(row.id);

            const timeoutMs = connection.hello.capabilities.includes(REMOTE_DEVICE_CAPABILITY)
              ? DEVICE_INVENTORY_PROBE_MS + 30_000
              : 30_000;

            const result = await connection.sendCommand({ case: "probeAgentTools", value: {} }, timeoutMs);

            if (!result.ok || !result.agentTools)
              return void skipped.push(`${row.id}: ${result.errorMessage || "probe failed"}`);
            await this.report(connection, result.agentTools);

            if (result.agentTools.tools.some(managedAgentTool)) managed.add(row.id);
          } catch (cause) {
            skipped.push(`${row.id}: ${ConnectError.from(cause).rawMessage}`);
          }
        }),
      );
    }

    if (managed.size) {
      await this.#options.checks.checkAutomation(managed);

      for (const id of managed) await this.#options.changed(id);
    }

    return create(ui.RefreshAgentToolsResponseSchema, { skipped });
  }

  async run(request: ui.RunAgentToolRequest): Promise<ui.RunAgentToolResponse> {
    const row = await this.#owned(workerId(request.workerId));
    const operation = request.operation;

    if (!operation) throw new ConnectError("choose an automation operation", Code.InvalidArgument);
    validateOperation(operation);
    const connection = this.#connection(row.id);
    const tool = this.#authorize(row, operation.tool);

    if (operation.operation === "screenshot" && !tool.screenshot)
      throw new ConnectError("this tool does not support screenshots", Code.FailedPrecondition);
    const result = await connection.sendCommand({ case: "runAgentTool", value: operation }, 90_000);

    if (!result.ok || !result.agentTool)
      throw new ConnectError(
        result.errorMessage || result.errorCode || "automation operation failed",
        Code.FailedPrecondition,
      );
    const output = result.agentTool;

    if (
      output.operation !== operation.operation ||
      Buffer.byteLength(output.text) > MAX_TEXT ||
      output.data.byteLength > MAX_IMAGE
    )
      throw new ConnectError("automation output is invalid or exceeds the size limit", Code.ResourceExhausted);

    if (output.data.byteLength && (operation.operation !== "screenshot" || output.mimeType !== "image/png"))
      throw new ConnectError("invalid automation image output", Code.FailedPrecondition);

    return create(ui.RunAgentToolResponseSchema, { result: output });
  }
}

export interface CoreAgentToolsMethods {
  installAgentTool(request: ui.InstallAgentToolRequest): Promise<ui.InstallAgentToolResponse>;
  refreshAgentTools(request: ui.RefreshAgentToolsRequest): Promise<ui.RefreshAgentToolsResponse>;
  runAgentTool(request: ui.RunAgentToolRequest): Promise<ui.RunAgentToolResponse>;
  setAgentToolEnabled(request: ui.SetAgentToolEnabledRequest): Promise<ui.WorkerOperationResponse>;
}

export const coreAgentToolsMethods: CoreAgentToolsMethods = {
  installAgentTool(this: GatewayCore, request) {
    return this.agentTools.install(request);
  },
  refreshAgentTools(this: GatewayCore, request) {
    return this.agentTools.refresh(request);
  },
  runAgentTool(this: GatewayCore, request) {
    return this.agentTools.run(request);
  },
  setAgentToolEnabled(this: GatewayCore, request) {
    return this.agentTools.setEnabled(request);
  },
};
