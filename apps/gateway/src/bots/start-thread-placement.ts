import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { isEntityId, splitId } from "@canopy/domain/computers";
import { SqlClient } from "effect/sql";
import { Predicate } from "effect";
import { isUuid } from "../store/uuid.ts";
import { requireTaskPool } from "../task-pools.ts";
import { desktopAccessNotice } from "./desktop-approval.ts";
import { approvalPrompt } from "./policy.ts";
import { forwardingApproval } from "./forwarding.ts";
import { poolApprovalMode } from "./task-pools.ts";
import { requiredString } from "./json.ts";
import { automationAccess, workerAgentTools } from "./tools/workers.ts";
import { Invalid } from "../store/errors.ts";
import { BOT_PROJECT_UNAVAILABLE, projectInBotScope } from "./project-scope.ts";
import type { BotPlatformHost } from "./ports.ts";
import type { BotTurn, PreparedBotTool, StoredCall } from "./types.ts";

/** A workspace ID binds the request to its project and worker across approval and execution. */
export async function resolveBotThreadPlacement(
  host: BotPlatformHost,
  turn: BotTurn,
  call: StoredCall,
  scope: readonly string[] | undefined,
): Promise<StoredCall & { desktopComputer?: string; pool?: ReturnType<typeof requireTaskPool> }> {
  if (call.tool.name !== "start_thread") return call;
  const projectId = call.arguments["project_id"];
  const workspaceId = call.arguments["workspace_id"];

  if (!Predicate.isString(workspaceId) || !isEntityId(workspaceId))
    throw new Invalid("Use a workspace ID from list_projects for the intended project and worker.");

  if (call.arguments["git_branch"] !== undefined && call.arguments["pool_id"] === undefined)
    throw new Invalid("Use git_branch only with an SSH worker pool.");

  // A completed call can be replayed for its receipt even if the worker has since gone offline.
  const automation =
    call.status !== "completed" &&
    (call.arguments["required_agent_tool"] !== undefined || call.arguments["worker_id"] !== undefined);

  if (call.arguments["pool_id"] !== undefined) {
    if (automation) throw new Invalid("A temporary worker cannot run tools on the selected computer. Omit pool_id.");

    if (
      !Predicate.isString(projectId) ||
      !isUuid(projectId) ||
      !isUuid(workspaceId) ||
      !projectInBotScope(scope, projectId)
    )
      throw new Invalid("Choose an accessible local project and source workspace from list_projects.");
    const args = call.arguments;

    if (["workspace_mode", "base_ref", "parent_thread_id", "model", "effort"].some((k) => args[k] !== undefined))
      throw new Invalid("With pool_id, omit other placement and model settings.");
    const pools = await host.automationPools(turn);
    const pool = requireTaskPool(pools, projectId, requiredString(args, "pool_id", 200));

    if (pool.grantId !== (call.tool.poolGrant?.id ?? "") || pool.pool_id !== args["pool_id"])
      throw new Invalid("The pool settings changed. Choose a pool again.");

    if (pool.source === "ssh") {
      const branch = call.tool.poolGrant?.branch;

      if (
        !branch ||
        !pool.branches.includes(branch) ||
        (args["git_branch"] !== undefined && args["git_branch"] !== branch)
      )
        throw new Invalid("Choose a git_branch from the pool’s branches in list_projects.");
    } else if (args["git_branch"] !== undefined) throw new Invalid("Use git_branch only with an SSH worker pool.");

    if (pool.provider !== args["provider"] || pool.provider_instance !== args["provider_instance"])
      throw new Invalid("Copy the pool’s provider and provider_instance from list_projects.");

    const project = (await host.overview()).projects.find(
      (p) => p.id === projectId && p.kind === "project" && !p.archivedAt,
    );

    if (!project?.workspaces.some((w) => w.id === workspaceId))
      throw new Invalid("Choose a workspace in this project.");

    return { ...call, pool };
  }

  if (projectId !== "scratch") {
    if (!Predicate.isString(projectId) || !isEntityId(projectId))
      throw new Invalid("Use the project ID from list_projects, or use scratch with a No project workspace.");

    if (!automation) return call;
  }

  const workspaceKey = workspaceId.toLowerCase();

  if (automation) {
    if (
      call.arguments["required_agent_tool"] === "browser" &&
      (splitId(workspaceKey).node || call.arguments["provider"] !== "codex")
    )
      throw new Invalid("Browser tasks require Codex on a worker connected to this gateway.");
    const access = await automationAccess(host, turn);

    if ("blocked" in access)
      throw new Invalid(
        access.blocked === "owner_permissions_required"
          ? "Selecting an automation tool requires owner permissions for this run."
          : "Selecting an automation tool requires a connection to Threads.",
      );

    if (access.mode === "read_only") throw new Invalid("Read-only threads cannot use automation tools.");
  }

  if (splitId(workspaceKey).node) await host.authorizeThreadCall(turn, call);
  const overview = await placementOverview(host, workspaceKey);

  const project = overview.projects.find(
    (entry) =>
      (projectId === "scratch" ? entry.kind === "scratch" : entry.id === projectId) &&
      entry.workspaces.some((workspace) => workspace.id === workspaceKey),
  );

  if (scope && (!project || !projectInBotScope(scope, project.id))) throw new Invalid(BOT_PROJECT_UNAVAILABLE);

  if (!project && projectId === "scratch")
    throw new Invalid("For scratch, choose a workspace under No project from list_projects.");

  if (!project || project.archivedAt) throw new Invalid("Choose a workspace in this project from list_projects.");

  let desktopComputer: string | undefined;

  if (automation) {
    const workspace = project.workspaces.find((entry) => entry.id === workspaceKey);
    const worker = requireAutomationTarget(overview.workers, workspace?.workerId, call);

    if (call.arguments["required_agent_tool"] === "desktop") {
      const label = computerName(worker);
      const duplicate = overview.workers.some((w) => w.id !== worker.id && computerName(w) === label);
      const { id, node } = splitId(worker.id);

      const machine = node
        ? (await host.linkedAgents.machine(await host.linkedAgents.peer(worker.id)))
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 100)
        : "";

      const name = duplicate ? `${label} (${id.slice(-8)})` : label;
      desktopComputer = machine && machine !== label ? `${name} · ${machine}` : name;
    }
  }

  return {
    ...call,
    ...(desktopComputer && { desktopComputer }),
    arguments: { ...call.arguments, project_id: project.id, workspace_id: workspaceKey },
  };
}

function computerName(worker: ui.Worker) {
  return (worker.name.trim() || worker.hostname.trim() || "Computer").replace(/\s+/g, " ").slice(0, 100);
}

function requireAutomationTarget(workers: ui.Worker[], workspaceWorker: string | undefined, call: StoredCall) {
  const workerId = call.arguments["worker_id"];
  const tool = call.arguments["required_agent_tool"];

  if (!workerId || (tool !== "desktop" && tool !== "browser" && tool !== "device"))
    throw new Invalid("Pass worker_id and required_agent_tool together using list_workers.");

  if (workspaceWorker !== workerId)
    throw new Invalid("The workspace is on a different worker. Choose a workspace on the requested computer.");

  const worker = workers.find((entry) => entry.id === workerId);

  if (!worker) throw new Invalid("The selected worker is unavailable. Check list_workers.");
  const status = workerAgentTools(worker)[tool];

  if (status !== "ready" && (tool === "desktop" || status !== "discovery")) {
    const label = { browser: "Agent Browser", desktop: "Agent Desktop", device: "Agent Device" }[tool];
    throw new Invalid(`${label} is unavailable on the selected worker (${status.replaceAll("_", " ")}).`);
  }

  return worker;
}

/** Bind the shortcut before planCall so the card, execution and linked confirmation all see the same id. */
export async function desktopWorkspace(host: BotPlatformHost, turn: BotTurn, callKey: string, workerId: string) {
  // A retry must reproduce the recorded arguments, even if the worker has gone offline.
  const [saved] = await host.actions.run(
    SqlClient.SqlClient.use(
      (sql) =>
        sql<{ workspace: string }>`SELECT c.arguments->>'workspace_id' AS workspace FROM bot_tool_calls c
      WHERE c.turn_id=${turn.id} AND c.call_key=${callKey} AND c.tool->>'source'='platform'
        AND c.tool->>'name'='start_thread' AND c.arguments->>'required_agent_tool'='desktop'
        AND c.arguments->>'worker_id'=${workerId} AND c.arguments->>'project_id'='scratch'`,
    ),
  );

  if (saved?.workspace) return saved.workspace;

  const access = await automationAccess(host, turn);

  if (!("mode" in access) || access.mode !== "allowed")
    throw new Invalid("Desktop access is unavailable in this turn.");
  const scope = await host.currentProjectIds(turn);
  const overview = await placementOverview(host, workerId);
  const worker = overview.workers.find((entry) => entry.id === workerId);

  if (!worker?.online) throw new Invalid("The selected computer is unavailable. Check that Canopy is running on it.");
  const scratch = overview.projects.find((p) => p.kind === "scratch" && !p.archivedAt);

  if (scope && (!scratch || !projectInBotScope(scope, scratch.id))) throw new Invalid(BOT_PROJECT_UNAVAILABLE);
  const workspace = scratch?.workspaces.find((w) => w.workerId === workerId);

  if (!workspace)
    throw new Invalid(
      "The selected computer cannot start tasks without a project. Check that Canopy is up to date and connected on it.",
    );

  return workspace.id;
}

async function placementOverview(host: BotPlatformHost, target: string) {
  if (!splitId(target).node) return host.overview();

  return host.linkedAgents.ui(
    "GetOverview",
    create(ui.GetOverviewRequestSchema, { botThreadAccess: true }),
    ui.GetOverviewResponseSchema,
    await host.linkedAgents.peer(target),
  );
}

export async function prepareDesktop(
  host: BotPlatformHost,
  turn: BotTurn,
  call: StoredCall,
  computer: string,
  ids: readonly string[],
): Promise<PreparedBotTool> {
  const prompt = [
    `Needs approval · Allow desktop access on ${computer}?`,
    desktopAccessNotice,
    requiredString(call.arguments, "prompt"),
  ].join("\n");

  const forwarding = await forwardingApproval(host, turn, ids, prompt);

  return {
    needsOwnerDecision: true,
    prompt: forwarding?.prompt ?? prompt,
    statusPhrase: `Using the desktop on ${computer}`,
    approvalArguments: { ...call.arguments, desktop_computer: computer },
  };
}

export async function prepareBotPool(
  host: BotPlatformHost,
  turn: BotTurn,
  call: StoredCall,
  pool: ReturnType<typeof requireTaskPool>,
  phrase: string,
  ids: readonly string[],
): Promise<PreparedBotTool> {
  const mode = poolApprovalMode(pool.bot_approval, call.arguments);

  if (mode !== "legacy" && mode !== "ask" && mode !== "automatic")
    throw new Invalid("This pool is unavailable. Choose a pool from list_projects.");

  const source =
    pool.source === "ssh" ? `Project repository via SSH · ${call.tool.poolGrant?.branch}` : "Committed files only";

  const limit = (usd: number) => (usd ? `$${usd}` : "No limit");

  const details = {
    pool: `${pool.name} (${pool.pool_id})`,
    source,
    estimated_rate: `$${pool.hourly_usd} per hour · ${pool.ttl_minutes} min per run`,
    task_limit: limit(pool.max_task_usd),
    monthly_pool_limit: limit(pool.monthly_usd),
    provider: `${pool.provider}/${pool.provider_instance}`,
    project_id: requiredString(call.arguments, "project_id"),
    workspace_id: requiredString(call.arguments, "workspace_id"),
    ...(call.arguments["title"] && { title: call.arguments["title"] }),
    prompt: requiredString(call.arguments, "prompt"),
  };

  const prompt = approvalPrompt(call.tool, details, phrase);
  const files = await forwardingApproval(host, turn, ids, prompt);

  return { prompt: files?.prompt ?? prompt, statusPhrase: phrase, ...(mode !== "legacy" && { poolApproval: mode }) };
}
