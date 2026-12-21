import { create } from "@bufbuild/protobuf";
import { AgentTool, RunAgentToolSchema, type CommandResult, type RunAgentTool } from "@canopy/contracts";
import { isRoutableDevice, validDeviceId } from "@canopy/domain/device-inventory";
import { BOT_AUTOMATION_CAPABILITY, REMOTE_DEVICE_CAPABILITY } from "@canopy/domain/release/protocol";
import { Code, ConnectError } from "@connectrpc/connect";
import type { DeviceInventories } from "../device-inventories.ts";
import { initialDeviceRevision } from "../store/device-sharing.ts";
import { isUuid } from "../store/uuid.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import type { AgentToolsOptions } from "./agent-tools.ts";
import { authorizeAgentTool, pinnedAgentTool, type AgentToolRow } from "./agent-tool-rows.ts";
import { validateAgentToolOperation } from "./agent-tools-validation.ts";

type Registration = Pick<AgentToolsOptions, "link" | "instanceId">;

export function botGrantRevision(
  row: AgentToolRow,
  tool: AgentTool,
  link: WorkerConnection | undefined,
  options: Registration,
) {
  if (
    !link?.isOpen ||
    options.link.connections.get(row.id) !== link ||
    link.registrationEpoch?.toString() !== row.epoch ||
    row.instance !== options.instanceId ||
    !link.hello.capabilities.includes("agent_tools_v1") ||
    !link.hello.capabilities.includes(BOT_AUTOMATION_CAPABILITY)
  )
    return "";

  if (tool === AgentTool.BROWSER) return row.browserGrantRevision;

  return tool === AgentTool.DEVICE && row.supported && link.hello.capabilities.includes(REMOTE_DEVICE_CAPABILITY)
    ? row.revision
    : "";
}

export function reservedBotSession(session: string) {
  return (
    (session.startsWith("browser-") && isUuid(session.slice(8))) ||
    (session.startsWith("device-") && isUuid(session.slice(7)))
  );
}

function validInputs(op: RunAgentTool) {
  const { tool, operation, target, value, app } = op;
  const browser = tool === AgentTool.BROWSER;

  if (app !== app.trim() || /[:/\\]/.test(app)) return false;
  const ref = browser ? /^@e\d+$/ : /^@e\d+(?:~s\d+)?$/;

  switch (operation) {
    case "open": {
      if (!browser) return !!app && !target && !value;
      const url = URL.parse(target);

      return /^https?:\/\//i.test(target) && url && !/[\s\\]/.test(target) && !url.username && !url.password && !value;
    }

    case "close":
      return !target && !value && (browser || !!app);
    case "click":
      return ref.test(target) && !value;
    case "type":
      return browser ? ref.test(target) : !target;
    case "fill":
      return ref.test(target);
    case "press":
      return browser
        ? !target && !!value.trim() && !value.startsWith("-")
        : /^(enter|return|back|home)$/i.test(target) && !value;
    default:
      return !target && !value && !app;
  }
}

/** Only a bot card session can request cleanup, never a thread ID or a Settings session. */
export function validateBotOperation(op: RunAgentTool, revision: string) {
  const { tool, session, platform, deviceId } = op;
  const browser = tool === AgentTool.BROWSER;
  const initial = browser ? "initial" : initialDeviceRevision;

  if (revision !== initial && !isUuid(revision))
    throw new ConnectError("Choose a current automation grant.", Code.PermissionDenied);

  if (
    !reservedBotSession(session) ||
    session !== session.toLowerCase() ||
    !session.startsWith(browser ? "browser-" : "device-") ||
    (!browser && (tool !== AgentTool.DEVICE || !["ios", "android"].includes(platform) || !validDeviceId(deviceId))) ||
    op.showBrowserWindow
  )
    throw new ConnectError("Invalid bot automation session or device.", Code.InvalidArgument);

  if (op.operation === "release") {
    if (op.app || op.target || op.value || op.windowId || (browser && (platform || deviceId)))
      throw new ConnectError("Release only accepts the bot session and its device.", Code.InvalidArgument);

    return;
  }

  validateAgentToolOperation(op);

  if (!validInputs(op)) throw new ConnectError("Invalid bot automation arguments.", Code.InvalidArgument);
}

interface Session {
  cleanup: RunAgentTool;
  revision: string;
  sent: boolean;
  closed: boolean;
  lastUsed: number;
  releasing?: Promise<void>;
}

/** Retain only the authenticated link and selectors needed to clean up a bot's worker session. */
export class BotToolSessions {
  readonly #sessions = new WeakMap<WorkerConnection, Map<string, Session>>();

  constructor(
    private readonly options: Registration,
    private readonly inventories: DeviceInventories,
  ) {}

  // The worker expires idle sessions itself. Also retire orphaned records if a linked home
  // disappears before sending release, leaving ample time for a slow command and rediscovery.
  #retireIdle(link: WorkerConnection, sessions: Map<string, Session>) {
    const cutoff = performance.now() - 10 * 60_000;

    for (const active of sessions.values()) {
      if (active.lastUsed < cutoff && !active.releasing)
        void this.#release(link, active).catch(() => {
          // A future admission can retry this cleanup.
          active.lastUsed = performance.now();
        });
    }
  }

  revoke(id: string, tool: AgentTool) {
    const link = this.options.link.connections.get(id);

    if (!link?.isOpen) return;

    for (const active of this.#sessions.get(link)?.values() ?? []) {
      if (active.cleanup.tool === tool)
        // The grant is already closed. Keep a failed cleanup for the bot home's final release.
        void this.#release(link, active).catch(() => {});
    }
  }

  #release(link: WorkerConnection, active: Session) {
    const { cleanup } = active;
    active.closed = true;

    if (!active.sent) {
      this.#sessions.get(link)?.delete(cleanup.session);

      return Promise.resolve();
    }

    active.releasing ??= link
      .sendCommand({ case: "runAgentTool", value: cleanup }, 15_000)
      .then((result) => {
        if (!result.ok || result.agentTool?.operation !== "release")
          throw new ConnectError("Could not release the automation session.", Code.Unavailable);
        this.#sessions.get(link)?.delete(cleanup.session);
      })
      .finally(() => {
        delete active.releasing;
      });

    return active.releasing;
  }

  async run(
    row: AgentToolRow,
    link: WorkerConnection,
    op: RunAgentTool,
    revision: string,
    reload: () => Promise<AgentToolRow>,
    send: () => Promise<CommandResult>,
  ) {
    validateBotOperation(op, revision);
    const { tool, session, platform, deviceId } = op;
    const sessions = this.#sessions.get(link) ?? new Map<string, Session>();
    this.#sessions.set(link, sessions);
    const active = sessions.get(session);

    if (
      active &&
      (active.revision !== revision || active.cleanup.platform !== platform || active.cleanup.deviceId !== deviceId)
    )
      throw new ConnectError("This bot session belongs to another grant or device.", Code.PermissionDenied);

    if (op.operation === "release") {
      if (active) await this.#release(link, active);

      return;
    }

    const authorize = (current: AgentToolRow) => {
      const info = authorizeAgentTool(current, tool);

      if (botGrantRevision(current, tool, link, this.options) !== revision || !pinnedAgentTool(info))
        throw new ConnectError("Automation access changed. Request access again.", Code.PermissionDenied);

      if (op.operation === "screenshot" && !info.screenshot)
        throw new ConnectError("This tool does not support screenshots.", Code.FailedPrecondition);

      if (tool === AgentTool.DEVICE && !current.sharing.noProject)
        throw new ConnectError("Share devices with No project on the selected worker.", Code.PermissionDenied);
    };

    authorize(row);

    if (!active) this.#retireIdle(link, sessions);

    if (!active && sessions.size >= 256)
      throw new ConnectError("Too many active automation sessions.", Code.ResourceExhausted);

    const current = active ?? {
      cleanup: create(RunAgentToolSchema, { tool, session, platform, deviceId, operation: "release" }),
      revision,
      sent: false,
      closed: false,
      lastUsed: performance.now(),
    };

    // Mark the session before awaiting a cold probe. A concurrent Stop must fence a delayed first action.
    current.lastUsed = performance.now();
    sessions.set(session, current);

    const check = () => {
      if (current.closed || sessions.get(session) !== current)
        throw new ConnectError("The automation session ended.", Code.Aborted);

      if (tool !== AgentTool.DEVICE) return;
      const device = this.inventories.cached(link)?.devices.find((d) => d.id === deviceId && d.platform === platform);

      if (
        !device?.booted ||
        !isRoutableDevice(device, false) ||
        (device.kind === "device" && !row.sharing.physicalDeviceIds.includes(deviceId))
      )
        throw new ConnectError("Choose a running device shared by this worker.", Code.PermissionDenied);

      // The worker's own reservation can mark a previously acquired target as busy.
      if (device.busy && !current.sent) throw new ConnectError("The chosen device is busy.", Code.FailedPrecondition);
    };

    const refresh = async () => {
      await this.inventories.refresh(link);
      row = await reload();
      authorize(row);
    };

    try {
      if (tool === AgentTool.DEVICE && !this.inventories.cached(link)) await refresh();
      check();
      const pending = send();
      current.sent = true;
      const result = await pending;

      row = await reload();
      authorize(row);

      // A long-running action may outlive the inventory. Verify the grant again after discovery.
      if (tool === AgentTool.DEVICE && !this.inventories.cached(link)) await refresh();
      check();

      return result;
    } finally {
      if (!current.sent && sessions.get(session) === current) sessions.delete(session);
    }
  }
}

/** A slow native discovery may finish after this overview. Other tools must still be listed. */
export async function refreshBotInventory(
  options: Registration,
  inventories: DeviceInventories,
  rows: ReadonlyMap<string, AgentToolRow>,
) {
  const probes = [];

  for (const row of rows.values()) {
    const link = options.link.connections.get(row.id);

    if (
      link &&
      row.enabled[String(AgentTool.DEVICE)] &&
      row.sharing.noProject &&
      botGrantRevision(row, AgentTool.DEVICE, link, options) &&
      inventories.pinned(link) &&
      !inventories.cached(link)
    )
      probes.push(inventories.refresh(link));
  }

  if (!probes.length) return;
  const wait = Promise.withResolvers<void>();
  const timer = setTimeout(wait.resolve, 5000);

  try {
    await Promise.race([Promise.all(probes), wait.promise]);
  } finally {
    clearTimeout(timer);
  }
}
