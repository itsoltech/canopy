import { PermissionMode, type ui } from "@canopy/contracts";
import { supportsNativeGoals } from "@canopy/domain/harnesses";
import { isPlatformCommand } from "./mentions.ts";
import {
  checkSandboxPlacement,
  ownerSandboxBinding,
  sandboxGoalText,
  SANDBOX_GOAL_UNAVAILABLE,
  SANDBOX_MODE_REQUIRED,
  SANDBOX_SHELL_UNAVAILABLE,
} from "./thread-sandbox.ts";
import { coreRun } from "./core-broadcast.ts";
import { coreState, InvalidError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { coreMessageMentions } from "./core-mentions.ts";
import { coreMessageAttachments } from "./core-attachments.ts";
import { coreShellInput } from "./core-shell.ts";
import { coreCheckQuoteSources } from "./quotes.ts";
import { checkedQuotes } from "../store/quotes.ts";

export async function prepareInitialMessage(core: GatewayCore, request: ui.CreateThreadRequest, ownerInput: boolean) {
  if (
    !request.initialAttachmentIds.length &&
    !request.initialMentions.length &&
    !request.initialQuotes.length &&
    !(ownerInput && request.initialMessage.startsWith("!"))
  )
    return;

  const projects = await coreRun(core, (s) => s.listProjects(core[coreState].options.userId));
  const workspace = projects.flatMap((p) => p.workspaces).find((w) => w.id === request.workspaceId);

  const files = request.initialAttachmentIds.length
    ? await coreMessageAttachments(core, request.initialAttachmentIds, workspace?.workerId ?? "")
    : undefined;

  const { mentions, goal } = await coreMessageMentions(
    core,
    {
      projectId: request.projectId,
      workspaceId: request.workspaceId,
      noRoleDelegation: Boolean(request.parentThreadId || request.sandboxProfileId || !ownerInput),
      cwd: request.cwd || workspace?.rootPath || "",
    },
    request.initialMessage,
    request.initialMentions,
    files?.files,
  );

  const quotes = checkedQuotes(
    request.initialQuotes,
    (reason) => new InvalidError(reason),
    request.initialMessage,
    request.initialMentions,
  );

  for (const quote of quotes)
    if (quote.sourceThreadId) await coreCheckQuoteSources(core, [quote], quote.sourceThreadId);

  if (goal !== undefined && files) throw new InvalidError("a /goal message cannot carry attachments");

  const shell = ownerInput
    ? coreShellInput(request.initialMessage, Boolean(files || request.initialMentions.length))
    : undefined;

  return { files, mentions, goal, quotes, shell };
}

export type InitialMessage = Awaited<ReturnType<typeof prepareInitialMessage>>;

export async function checkCreationInput(core: GatewayCore, request: ui.CreateThreadRequest) {
  if (
    !supportsNativeGoals(request.provider) &&
    request.initialMentions.some((m) => isPlatformCommand(m) && m.name === "goal")
  )
    throw new InvalidError("This provider does not support native goals.");

  const sandbox = await creationSandbox(core, request);

  if (sandbox && request.initialMessage.startsWith("!")) throw new InvalidError(SANDBOX_SHELL_UNAVAILABLE);

  if (sandbox && sandboxGoalText(request.initialMessage)) throw new InvalidError(SANDBOX_GOAL_UNAVAILABLE);

  return sandbox;
}

async function creationSandbox(core: GatewayCore, request: ui.CreateThreadRequest) {
  if (!request.sandboxProfileId) return;

  if (request.permissionMode !== PermissionMode.FULL_AUTO) throw new InvalidError(SANDBOX_MODE_REQUIRED);

  const profile = await ownerSandboxBinding(core, request.sandboxProfileId, request.sandboxProfileDigest);
  const projects = await coreRun(core, (s) => s.listProjects(core[coreState].options.userId));
  const workspace = projects.flatMap((project) => project.workspaces).find((item) => item.id === request.workspaceId);

  if (!workspace) throw new InvalidError("Workspace not found.");
  await checkSandboxPlacement(core, workspace.workerId, request.provider, request.providerProfileId, profile);

  return profile;
}
