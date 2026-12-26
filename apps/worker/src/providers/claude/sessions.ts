import { query, type Options, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { PermissionMode, type ThreadSpec } from "@canopy/contracts";
import { AsyncChannel } from "@canopy/transport";
import type { BackgroundProcessScopeSource } from "@canopy/process-governor";
import { ClaudeEventMapper } from "./mapping.ts";
import { claudePermissions } from "./permissions.ts";
import { switchSessionMode } from "./mode-switch.ts";
import { transcriptPath } from "./transcript.ts";

import type { ClaudeInstanceRuntime, ClaudeThreadContext, Session } from "./thread-types.ts";
import type { claudeRuntime } from "./session-runtime.ts";
import { sessionPermissions } from "./session-permissions.ts";
import { fileSize } from "./session-io.ts";
import { claudeQueryConfiguration } from "./query-configuration.ts";
import { TurnAdmissionCancelled } from "../turn-input.ts";
import { threadInstructions } from "../thread-instructions.ts";
import { claudeSessionMcp } from "./session-mcp.ts";
import { claudeShellGuard } from "./shell-access.ts";
import { invalidateSessionPermissions } from "./live-permissions.ts";
import { checkClaudeSandboxStartup, claudeSandboxProfile, preflightClaudeSandbox } from "./sandbox-profile.ts";
import { claudeSecretHooks } from "./secret-hooks.ts";
import {
  activeProjectAgentPolicy,
  checkClaudeProjectAgentStartup,
  claudeProjectAgentPolicy,
  projectAgentPolicyKey,
} from "./project-agent-policy.ts";
import { claudeProjectAgentSkills } from "./project-agent-skills.ts";
import { spawnClaude } from "./spawn.ts";

export function claudeSessions(
  ctx: ClaudeThreadContext,
  runtime: ReturnType<typeof claudeRuntime>,
  consume: (session: Session) => Promise<void>,
) {
  const switchMode = (session: Session, mode: PermissionMode) =>
    switchSessionMode(session, mode, { invalidate: () => invalidateSessionPermissions(session) });

  return { open: openClaudeSession.bind(null, ctx, runtime, consume), switchMode };
}

async function openClaudeSession(
  ctx: ClaudeThreadContext,
  launch: ReturnType<typeof claudeRuntime>,
  consume: (session: Session) => Promise<void>,
  spec: ThreadSpec,
  model: string,
  effort: Options["effort"],
  mode: PermissionMode,
  recoveryContext = "",
  canSubmit: () => boolean = () => true,
  serviceTier = "default",
): Promise<Session> {
  const { options, sessions } = ctx;
  const { sessionRuntime, homes, queryRuntime, sessionExists, inHome } = launch;
  const canUseTool = sessionPermissions(options);
  const sandboxProfile = claudeSandboxProfile(spec.sandboxProfile, mode);
  const profile = options.profile(spec.providerProfileId);

  if (!profile) throw new Error(`provider profile "${spec.providerProfileId || "native"}" is not available`);
  const sessionId = spec.providerThreadId || spec.threadId;
  const runtime = await sessionRuntime(profile, spec);
  const resume = await homes.resume(spec, runtime.home, sessionExists);
  const permissions = claudePermissions(mode);
  const input = new AsyncChannel<SDKUserMessage>();
  const abort = new AbortController();
  const busCalls = new Map<string, string[]>();
  let session: Session | undefined;
  let backgroundScope: BackgroundProcessScopeSource | undefined;
  const turnId = () => session?.turn?.turnId ?? "";

  const attachments = options.attachmentsDir?.(spec.threadId);
  const secrets = options.secretsDir?.(spec.threadId);
  const profileLaunch = queryRuntime(profile, runtime);
  const policy = activeProjectAgentPolicy(spec.agentToolPolicy);
  const role = claudeProjectAgentPolicy(policy, profileLaunch, options.nativeTools, !!sandboxProfile);

  const configuration = await claudeQueryConfiguration(
    runtime,
    spec.cwd,
    spec.scratch,
    options.baseEnv,
    { ...profileLaunch, ...permissions.options },
    serviceTier,
    { allowedDomains: sandboxProfile?.profile.allowedDomains },
  );

  const instructions = await sessionInstructions(configuration, spec, runtime.home, resume ? "" : recoveryContext);

  const current = () => (sessions.get(spec.threadId) === session ? session : undefined);
  const guard = await claudeShellGuard(spec, configuration.options, current, runtime.home, inHome);
  const mcp = role.allowlist ? undefined : claudeSessionMcp(options, spec, turnId, busCalls, guard);

  const readOnly = () => (session?.mode ?? mode) === PermissionMode.READ_ONLY;
  const secretHooks = claudeSecretHooks(spec.threadId, sessionId, readOnly);

  const close = () => closeSessionResources(secretHooks.close, mcp?.close, configuration.close);

  const queryOptions: Options = {
    cwd: spec.cwd,
    // The thread's attachments live outside the workspace (docs/protocol.md, "Załączniki").
    ...((attachments || secrets) && {
      additionalDirectories: [attachments, secrets].filter((p): p is string => !!p),
    }),
    ...(model && { model }),
    ...(effort && { effort }),
    ...configuration.options,
    spawnClaudeCodeProcess: (options) => spawnClaude(options, (scope) => (backgroundScope = scope)),
    ...(resume ? { resume: sessionId } : { sessionId }),
    includePartialMessages: true,
    hooks: { ...secretHooks.hooks, PreToolUse: [...secretHooks.hooks.PreToolUse, guard.hook] },
    enableFileCheckpointing: true,
    canUseTool: canUseTool(spec, turnId, () => session?.autoAllow ?? "none", secretHooks.protectBash),
    // dontAsk denies whatever is not pre-approved. Gateway enforces connector grants and permission modes.
    allowedTools: mcp?.allowedTools ?? [],
    ...role.toolOptions,
    // The platform stops background tasks one by one (StopTask): an interrupt spares them.
    perTaskStopAffordance: true,
    // Only the platform's MCP servers: the device owner's would leak their tools and accounts.
    strictMcpConfig: true,
    mcpServers: mcp?.servers(spec.connectorTools) ?? {},
    systemPrompt: {
      type: "preset",
      preset: "claude_code",
      // A recorded prompt otherwise ignores a changed append on resume, including platform instructions.
      snapshot: false,
      ...(instructions && { append: instructions }),
    },
    abortController: abort,
  };

  const q = await openQuery(
    input,
    queryOptions,
    close,
    canSubmit,
    sandboxProfile && { runtime, allowedDomains: sandboxProfile.profile.allowedDomains, inHome },
    policy?.skills,
  );

  const transcript = transcriptPath(runtime.home, sessionId);
  session = {
    refreshConnectors: mcp?.refreshFor(q) ?? (async () => {}),
    threadId: spec.threadId,
    sessionId,
    cwd: spec.cwd,
    query: q,
    backgroundProcessScope: () => backgroundScope?.(),
    secretHooks,
    input,
    mapper: sessionMapper(resume, sessionId, spec.providerBindingId),
    abort,
    busCalls,
    turn: undefined,
    admitting: true,
    model,
    serviceTier,
    mode,
    sandboxProfileDigest: sandboxProfile?.digest,
    agentToolPolicyKey: projectAgentPolicyKey(policy),
    autoAllow: permissions.autoAllow,
    outputs: new Map(),
    home: runtime.home,
    // Verdicts of earlier turns are already recorded: read only what this process adds.
    transcript: { path: transcript, offset: transcript ? fileSize(transcript) : 0, tail: "" },
    io: Promise.resolve(),
    hadTasks: false,
    closing: false,
    closeTimer: undefined,
    done: Promise.resolve(),
  };
  // oxlint-disable-next-line typescript/no-misused-promises -- Promise.finally waits for resource cleanup on both outcomes before session.done settles.
  session.done = consume(session).finally(close);
  sessions.set(spec.threadId, session);

  return session;
}

async function sessionInstructions(
  configuration: Awaited<ReturnType<typeof claudeQueryConfiguration>>,
  spec: ThreadSpec,
  home: string,
  recoveryContext: string,
) {
  try {
    const skills = spec.agentToolPolicy?.skills ?? [];

    const skillContext = claudeProjectAgentSkills(
      skills,
      spec.cwd,
      home,
      configuration.options.plugins,
      !!spec.sandboxProfile,
    );

    return [configuration.instructions, threadInstructions(spec.instructions), skillContext, recoveryContext]
      .filter(Boolean)
      .join("\n\n");
  } catch (error) {
    await configuration.close();
    throw error;
  }
}

function sessionMapper(resume: boolean, providerThreadId: string, providerBindingId: string) {
  return new ClaudeEventMapper(undefined, resume, "", { providerThreadId, providerBindingId });
}

async function closeSessionResources(
  closeSecretHooks: () => void,
  closeMcp: (() => Promise<void>) | undefined,
  closeConfiguration: () => Promise<void>,
) {
  closeSecretHooks();

  try {
    await closeMcp?.();
  } finally {
    await closeConfiguration();
  }
}

async function openQuery(
  input: AsyncChannel<SDKUserMessage>,
  options: Options,
  close: () => Promise<void>,
  canSubmit: () => boolean,
  sandbox?: {
    runtime: ClaudeInstanceRuntime;
    allowedDomains: readonly string[];
    inHome: ReturnType<typeof claudeRuntime>["inHome"];
  },
  roleSkills?: readonly string[],
) {
  let q: ReturnType<typeof query> | undefined;

  try {
    const version = sandbox
      ? await preflightClaudeSandbox(options, sandbox.runtime, sandbox.allowedDomains, sandbox.inHome)
      : undefined;

    if (!canSubmit()) throw new TurnAdmissionCancelled();
    q = query({ prompt: input, options });

    if (version) await checkClaudeSandboxStartup(q, version, options.abortController);

    if (roleSkills) await checkClaudeProjectAgentStartup(q, roleSkills, !!sandbox);

    return q;
  } catch (cause) {
    options.abortController?.abort();
    input.close();
    q?.close();
    await close();
    throw cause;
  }
}
