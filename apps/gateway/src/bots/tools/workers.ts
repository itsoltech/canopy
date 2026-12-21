import { AgentTool, PermissionMode, Provider, type ui } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import { isRoutableDevice, safeDeviceInventory } from "@canopy/domain/device-inventory";
import { agentToolVersionMatches, isPreviewReady } from "@canopy/domain/release/agent-tools";
import { define, label, object, str } from "./shared.ts";
import { NotFound } from "../../store/store.ts";
import { botThreadConnectionEnabled, ownerModuleEnabled } from "../../store/module-access.ts";
import { SettingsStore } from "../../store/settings.ts";
import { botThreadPermission } from "../thread-permission.ts";
import { privateDesktopTarget } from "../desktop-target.ts";
import { projectInBotScope } from "../project-scope.ts";
import type { BotPlatformHost } from "../ports.ts";
import type { BotTurn } from "../types.ts";

type AutomationMode = "allowed" | "read_only";

type AutomationPolicy = { mode: AutomationMode; webAccess: boolean };

export async function automationComputerName(host: BotPlatformHost, workers: readonly ui.Worker[], worker: ui.Worker) {
  const label = computerName(worker);
  const duplicate = workers.some((w) => w.id !== worker.id && computerName(w) === label);
  const { id, node } = splitId(worker.id);

  const machine = node
    ? (await host.linkedAgents.machine(await host.linkedAgents.peer(worker.id)))
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 100)
    : "";

  const name = duplicate ? `${label} (${id.slice(-8)})` : label;

  return machine && machine !== label ? `${name} · ${machine}` : name;
}

function computerName(worker: ui.Worker) {
  return (worker.name.trim() || worker.hostname.trim() || "Computer").replace(/\s+/g, " ").slice(0, 100);
}

/** Delegated automation always requires a connection to Threads. */
export async function automationAccess(
  host: BotPlatformHost,
  turn: BotTurn,
): Promise<AutomationPolicy | { blocked: "owner_permissions_required" | "threads_unavailable" }> {
  const access = await host.bots.run((s) => s.memoryAccess(host.userId, turn));

  if (!access.ownerAccess) return { blocked: "owner_permissions_required" };

  if (!(await host.actions.run(botThreadConnectionEnabled(host.userId)))) return { blocked: "threads_unavailable" };

  return automationPolicy(host, turn);
}

async function automationPolicy(host: BotPlatformHost, turn: BotTurn): Promise<AutomationPolicy> {
  const bot = await host.bots.get(turn.bot_id);
  const defaults = await host.actions.run(SettingsStore.use((s) => s.user(host.userId)));

  const permission = botThreadPermission(bot.configuration!, defaults.threadDefaults?.permissionMode);

  return {
    mode: permission === PermissionMode.READ_ONLY ? "read_only" : "allowed",
    webAccess: bot.configuration!.webAccess !== false,
  };
}

/** Private automation calls need Bots and the owner's permission even without Threads. */
async function workerAccess(host: BotPlatformHost, turn: BotTurn) {
  const access = await automationAccess(host, turn);

  if (
    "blocked" in access &&
    (access.blocked === "owner_permissions_required" ||
      !(await host.actions.run(ownerModuleEnabled(host.userId, "bots"))))
  )
    return access;

  const policy = "mode" in access ? access : await automationPolicy(host, turn);
  const desktop = await host.actions.run(privateDesktopTarget(host.userId, turn));

  if ("blocked" in access && !desktop) return access;

  return {
    ...policy,
    threads: "mode" in access,
    direct: desktop ? policy.mode : undefined,
    workerId: policy.mode === "allowed" ? desktop?.workerId : undefined,
  };
}

/** Only return fixed states. Tool reports may contain paths, logs and device identifiers. */
function toolStatus(worker: ui.Worker, tool: AgentTool) {
  if (!worker.online) return "offline";
  const entry = worker.agentTools.find((item) => item.tool?.tool === tool);

  if (!entry?.tool) return "not_reported";
  const info = entry.tool;

  if (info.install?.state === "running") return "installing";

  if (entry.blockedReason) return "worker_update_required";

  if (!entry.enabled) return "disabled";

  if (!info.installed) return "not_installed";

  if (!agentToolVersionMatches(info)) return "version_mismatch";

  if (!isPreviewReady(info)) return "needs_setup";

  return info.ready ? "ready" : "discovery";
}

function linkBlocker(worker: ui.Worker, computers: readonly ui.LinkedComputer[]) {
  if (!worker.online) return "offline";
  const peer = computers.find((computer) => computer.nodeId === worker.nodeId);

  if (peer?.viaNodeId) return "direct_link_required";

  if (peer?.configUpdateNodeId) return "worker_update_required";

  if (peer && (!peer.shareConfig || !peer.peerShareConfig)) return "share_configuration_required";

  return undefined;
}

export function directDesktopStatus(worker: ui.Worker, computers: readonly ui.LinkedComputer[]) {
  const status = linkBlocker(worker, computers) ?? toolStatus(worker, AgentTool.DESKTOP);
  const grant = worker.agentTools.find((entry) => entry.tool?.tool === AgentTool.DESKTOP)?.desktopGrantRevision;

  return status === "ready" && !grant ? "worker_update_required" : status;
}

type BotTool = AgentTool.BROWSER | AgentTool.DEVICE;

function botGrant(worker: ui.Worker, tool: BotTool) {
  return worker.agentTools.find((entry) => entry.tool?.tool === tool)?.botGrantRevision;
}

/** The live grant revision also signals support for isolated bot sessions on the target worker. */
function botToolStatus(worker: ui.Worker, tool: BotTool) {
  const status = toolStatus(worker, tool);

  if (status !== "ready") return status;
  const entry = worker.agentTools.find((item) => item.tool?.tool === tool);

  if (!entry?.botGrantRevision) return "worker_update_required";

  if (tool === AgentTool.DEVICE) {
    if (!entry.remoteDeviceSupported || entry.sharingRevision !== entry.botGrantRevision)
      return "worker_update_required";

    if (!entry.deviceSharing?.noProject) return "device_sharing_required";
  }

  return "ready";
}

export function directToolStatus(worker: ui.Worker, computers: readonly ui.LinkedComputer[], tool: BotTool) {
  return linkBlocker(worker, computers) ?? botToolStatus(worker, tool);
}

/** Bot sessions have no project. Never expose unshared device IDs or discovery diagnostics. */
export function botDevices(worker: ui.Worker) {
  if (botToolStatus(worker, AgentTool.DEVICE) !== "ready") return [];
  const entry = worker.agentTools.find((item) => item.tool?.tool === AgentTool.DEVICE);
  const inventory = entry?.tool?.deviceInventory;

  if (!inventory) return [];
  const physical = entry?.deviceSharing?.physicalDeviceIds;

  return safeDeviceInventory(inventory)
    .devices.filter(
      (device) =>
        device.booted && isRoutableDevice(device, false) && (device.kind !== "device" || physical?.includes(device.id)),
    )
    .map(({ id, name, platform, kind, busy }) => ({ device_id: id, platform, name, kind, busy }));
}

type ToolAccess = AutomationMode | "no_workspace" | "threads_unavailable";

export function workerAgentTools(worker: ui.Worker, access: ToolAccess = "allowed") {
  const blocked = access === "allowed" ? undefined : access;

  return {
    browser: blocked ?? toolStatus(worker, AgentTool.BROWSER),
    desktop: blocked ?? toolStatus(worker, AgentTool.DESKTOP),
    device: blocked ?? toolStatus(worker, AgentTool.DEVICE),
  };
}

function listedAutomation(
  worker: ui.Worker,
  computers: readonly ui.LinkedComputer[],
  access: Awaited<ReturnType<typeof workerAccess>>,
  workspace: boolean,
) {
  if ("blocked" in access) return { automation_blocked: access.blocked };
  const delegation = !access.threads ? "threads_unavailable" : workspace ? access.mode : "no_workspace";
  const threads = workerAgentTools(worker, delegation);

  if (!access.direct) return { agent_tools: threads };

  if (access.direct === "read_only") return { agent_tools: { ...threads, desktop: "read_only" } };

  const browser = access.webAccess ? directToolStatus(worker, computers, AgentTool.BROWSER) : "web_access_disabled";
  const device = directToolStatus(worker, computers, AgentTool.DEVICE);
  const desktop = directDesktopStatus(worker, computers);

  return {
    // Older workers can still host delegated tasks. Keep their existing summary separate from direct readiness.
    agent_tools: {
      desktop,
      browser: botGrant(worker, AgentTool.BROWSER) ? browser : threads.browser,
      device: botGrant(worker, AgentTool.DEVICE) ? device : threads.device,
    },
    direct_tools: { desktop, browser, device },
    thread_tools: threads,
    devices: device === "ready" ? botDevices(worker) : [],
  };
}

export const workerTools = [
  define(
    "list_workers",
    "List accessible workers, linked computers, OS and provider instances. When direct tools are available check direct_tools for ready. Pass id as worker_id. Choose use_browser for ordinary websites, use_device with platform and device_id from devices for a phone, simulator or emulator, and use_desktop for a desktop app or the owner's existing browser window. No project, workspace or provider is needed for direct actions. Only for Desktop prefer last_desktop_target unless the owner chose another computer. Clarify ambiguous targets. Keep the requested target if blocked. For a separate thread check thread_tools (otherwise agent_tools) and match a workspace from list_projects. Registration requires the user. Bots cannot obtain credentials.",
    object({}),
    "Checking workers",
    async ({ host, turn }) => {
      const access = await workerAccess(host, turn);
      const direct = "mode" in access && access.direct === "allowed";

      const { workers, projects, computers } = await host.linkedAgents.overview(direct ? "bot-automation" : undefined);

      const scope = "mode" in access && access.threads ? await host.currentProjectIds(turn) : [];
      const last = "mode" in access ? access.workerId : undefined;
      const missing = !!last && !workers.some((worker) => worker.id === last);

      // Only delegated tools need a workspace in the bot's project scope.
      const targets = new Set(
        projects
          .filter((p) => !p.archivedAt && projectInBotScope(scope, p.id))
          .flatMap((p) => p.workspaces.map((w) => w.workerId)),
      );

      return Promise.all(
        workers.map(async (w) => ({
          id: w.id,
          node_id: w.nodeId,
          machine: await host.linkedAgents.machine(w.nodeId),
          name: w.name,
          online: w.online,
          os: w.os,
          hostname: w.hostname,
          ...(last === w.id && { last_desktop_target: true }),
          ...(missing && { last_desktop_target_missing: true }),
          ...listedAutomation(w, computers, access, targets.has(w.id)),
          provider_instances: w.providerInstances.map((i) => ({
            id: i.id,
            label: i.label,
            provider: Provider[i.harness],
            enabled: i.enabled,
            available: i.available,
          })),
        })),
      );
    },
    "read",
  ),
  define(
    "list_directory",
    "Workers: browse any accessible absolute directory using the same remote DirectoryPicker API as the UI. Empty path opens the worker's home; / opens the filesystem root on POSIX. No file content, local filesystem or directory creation.",
    object({ worker_id: str, path: str }, ["worker_id"]),
    (a) => `Checking directories on ${label(a["worker_name"], "a worker")}`,
    async ({ host, string, optional }) => {
      if (!(await host.overview()).workers.some((w) => w.id === string("worker_id")))
        throw new NotFound("worker not found");
      const listing = await host.listDirectory(string("worker_id"), optional("path"));

      return {
        path: listing.path,
        entries: listing.entries.map((e) => ({ name: e.name, is_directory: e.isDir, is_git_repo: e.isGitRepo })),
      };
    },
    "read",
  ),
];
