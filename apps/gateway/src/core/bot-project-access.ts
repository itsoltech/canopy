import { desktopPlacement } from "../bots/desktop-placement.ts";
import { nodeRef, splitId } from "@canopy/domain/computers";
import { BOT_PROJECT_UNAVAILABLE, projectInBotScope } from "../bots/project-scope.ts";
import { botProjectTargets, usesBotProjectScope, type BotProjectTargets } from "../bots/project-targets.ts";
import { botProjectIds, checkBotProjectTargets } from "../bots/store-project-access.ts";
import type { BotTurn, StoredCall } from "../bots/types.ts";
import { Invalid } from "../store/errors.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

export function currentBotProjectIds(core: GatewayCore, turn: BotTurn) {
  const { actions, options } = core[coreState];

  return actions.run(botProjectIds(options.userId, turn.bot_id));
}

/** The linked gateway attests the target's project; reference strings alone do not carry this authority. */
async function checkLinkedProjectTargets(
  core: GatewayCore,
  scope: readonly string[],
  targets: BotProjectTargets,
  call: StoredCall,
) {
  for (const ref of targets.threads.filter((id) => splitId(id).node)) {
    const thread = await core.linkedAgents.thread(ref, "bot-thread");

    if (!thread || !projectInBotScope(scope, thread.projectId)) throw new Invalid(BOT_PROJECT_UNAVAILABLE);
  }

  if (targets.workspaces.some((id) => splitId(id).node)) {
    const projects = (await core.linkedAgents.overview("bot-thread")).projects;

    for (const ref of targets.workspaces.filter((id) => splitId(id).node)) {
      const project = projects.find((p) => p.workspaces.some((w) => w.id === ref));

      const desktop = desktopPlacement(call);

      if (
        desktop &&
        project?.id === desktop.project &&
        project.kind === "scratch" &&
        !project.archivedAt &&
        project.workspaces.some((w) => w.id === desktop.workspace && w.workerId === desktop.worker)
      )
        continue;

      if (!project || !projectInBotScope(scope, project.id)) throw new Invalid(BOT_PROJECT_UNAVAILABLE);
    }
  }

  if (splitId(targets.request).node) {
    const thread = targets.threads[0];

    if (!thread || !splitId(thread).node) throw new Invalid(BOT_PROJECT_UNAVAILABLE);
    const snapshot = await core.linkedAgents.snapshot(thread, "bot-thread");

    if (
      !snapshot.thread ||
      !projectInBotScope(scope, snapshot.thread.projectId) ||
      !snapshot.interactions.some((i) => i.requestId === targets.request)
    )
      throw new Invalid(BOT_PROJECT_UNAVAILABLE);
  }
}

export async function authorizeBotProjectCall(
  core: GatewayCore,
  turn: BotTurn,
  call: StoredCall,
  scope: readonly string[] | undefined,
) {
  if (!scope || !usesBotProjectScope(call)) return;
  const { actions, options } = core[coreState];
  const computers = core.computers;
  const targets = botProjectTargets(call);

  if (call.tool.name !== "archive_threads")
    targets.threads = targets.threads.map((id) => computers?.redirects.map("thread", id) ?? id);
  targets.threads = [...new Set(targets.threads)];

  // A home-qualified resource in the arguments only works if the underlying tool also accepts that routing.
  const home = computers && nodeRef(computers.hello().nodeId);

  if (home && [...targets.threads, ...targets.workspaces, targets.request].some((id) => splitId(id).node === home))
    throw new Invalid(BOT_PROJECT_UNAVAILABLE);

  await actions.run(checkBotProjectTargets(options.userId, turn.bot_id, call, scope, targets));
  await checkLinkedProjectTargets(core, scope, targets, call);
}
