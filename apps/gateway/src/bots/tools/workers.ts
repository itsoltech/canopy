import { AgentTool, PermissionMode, Provider, type ui } from "@canopy/contracts";
import { agentToolVersionMatches, isPreviewReady } from "@canopy/domain/release/agent-tools";
import { define, label, object, str } from "./shared.ts";
import { NotFound } from "../../store/store.ts";
import { botThreadConnectionEnabled } from "../../store/module-access.ts";
import { SettingsStore } from "../../store/settings.ts";
import { botThreadPermission } from "../thread-permission.ts";
import { privateDesktopTarget } from "../desktop-target.ts";
import { projectInBotScope } from "../project-scope.ts";
import type { BotPlatformHost } from "../ports.ts";
import type { BotTurn } from "../types.ts";

/** list_workers also serves outside participants and installations without Threads. */
export async function automationAccess(
  host: BotPlatformHost,
  turn: BotTurn,
): Promise<{ mode: "allowed" | "read_only" } | { blocked: "owner_permissions_required" | "threads_unavailable" }> {
  const access = await host.bots.run((s) => s.memoryAccess(host.userId, turn));

  if (!access.ownerAccess) return { blocked: "owner_permissions_required" };

  if (!(await host.actions.run(botThreadConnectionEnabled(host.userId)))) return { blocked: "threads_unavailable" };
  const bot = await host.bots.get(turn.bot_id);
  const defaults = await host.actions.run(SettingsStore.use((s) => s.user(host.userId)));

  const permission = botThreadPermission(bot.configuration!, defaults.threadDefaults?.permissionMode);

  return { mode: permission === PermissionMode.READ_ONLY ? "read_only" : "allowed" };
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

type ToolAccess = "allowed" | "read_only" | "no_workspace";

export function workerAgentTools(worker: ui.Worker, access: ToolAccess = "allowed", desktopAccess = access) {
  const blocked = access === "allowed" ? undefined : access;

  return {
    browser: blocked ?? toolStatus(worker, AgentTool.BROWSER),
    desktop: desktopAccess === "allowed" ? toolStatus(worker, AgentTool.DESKTOP) : desktopAccess,
    device: blocked ?? toolStatus(worker, AgentTool.DEVICE),
  };
}

export const workerTools = [
  define(
    "list_workers",
    "List accessible workers, linked computers, OS and provider instances. With owner permissions, agent_tools shows access for delegated threads. Check desktop for a specific app or the owner's existing browser window and browser for a separate Canopy Browser session. Use ready, or discovery to find or reserve a device. Pass id as worker_id. Only start_thread needs a matching workspace from list_projects. For use_desktop prefer last_desktop_target unless the owner chose another computer. Clarify ambiguous targets. If blocked, explain why and keep the requested target. Registration requires the user. Bots cannot obtain credentials.",
    object({}),
    "Checking workers",
    async ({ host, turn }) => {
      const { workers, projects } = await host.linkedAgents.overview();
      const access = await automationAccess(host, turn);
      const scope = "mode" in access ? await host.currentProjectIds(turn) : [];

      const desktop =
        "mode" in access && access.mode === "allowed"
          ? await host.actions.run(privateDesktopTarget(host.userId, turn))
          : undefined;

      const missing = !!desktop?.workerId && !workers.some((worker) => worker.id === desktop.workerId);

      // Only use_desktop has its own scratch placement. Keep Browser and Device on scoped projects.
      const workersWithWorkspace = (eligible: (project: ui.Project) => boolean) =>
        new Set(
          projects.filter((p) => !p.archivedAt && eligible(p)).flatMap((p) => p.workspaces.map((w) => w.workerId)),
        );

      const targets = workersWithWorkspace((p) => projectInBotScope(scope, p.id));
      const desktopTargets = desktop ? workersWithWorkspace((p) => p.kind === "scratch") : targets;

      return Promise.all(
        workers.map(async (w) => ({
          id: w.id,
          node_id: w.nodeId,
          machine: await host.linkedAgents.machine(w.nodeId),
          name: w.name,
          online: w.online,
          os: w.os,
          hostname: w.hostname,
          ...(desktop?.workerId === w.id && { last_desktop_target: true }),
          ...(missing && { last_desktop_target_missing: true }),
          ...("mode" in access
            ? {
                agent_tools: workerAgentTools(
                  w,
                  targets.has(w.id) ? access.mode : "no_workspace",
                  desktopTargets.has(w.id) ? access.mode : "no_workspace",
                ),
              }
            : { automation_blocked: access.blocked }),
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
