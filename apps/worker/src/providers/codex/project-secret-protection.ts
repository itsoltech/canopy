import { resolve } from "node:path";
import type { ThreadSpec } from "@canopy/contracts";
import { Effect, Schema } from "effect";
import type { Journal } from "../../journal/index.ts";
import { projectSecretGuard } from "../../runtime/project-secret-guard.ts";
import { isString } from "../json.ts";
import { codexThreadProvider, type CodexAppServerLaunch } from "./launch.ts";
import {
  envValue,
  resolveNativeProtectedRoute,
  resolveNativeRouteFromAppServer,
  resolveProxyProtectedRoute,
  type CodexRouteRpc,
  type ProtectedRoute,
} from "./project-secret-route.ts";
import {
  codexModelPath,
  codexResponsesHttpFallback,
  proxyNativeModelsRequest,
  redactCodexJson,
  redactModelRequest,
} from "./project-secret-transport.ts";
import type { CodexThreadContext } from "./thread-types.ts";

export { resolveNativeProtectedRoute };

const HookInput = Schema.Struct({
  hook_event_name: Schema.Literals(["SessionStart", "PostToolUse"]),
  session_id: Schema.String,
  tool_response: Schema.optionalKey(Schema.Json),
});

interface ProtectedThread {
  readonly path: string;
  readonly guard: ReturnType<typeof projectSecretGuard>;
  route: ProtectedRoute;
  nativeId?: string;
  marked?: () => Promise<boolean>;
  hookSeen: boolean;
  retired: boolean;
  authInvalidated: boolean;
}

async function respondToHook(request: Request, native: ReadonlyMap<string, ProtectedThread>) {
  try {
    const payload = Schema.decodeUnknownSync(HookInput)(await request.json());
    const thread = native.get(payload.session_id);

    if (!thread || thread.retired) return Response.json({});

    if (payload.hook_event_name === "SessionStart") {
      thread.hookSeen = true;

      return Response.json({});
    }

    if (payload.tool_response === undefined) return Response.json({});
    const original = JSON.stringify(payload.tool_response);
    const safe = redactCodexJson(payload.tool_response, thread.guard.redact);
    const encoded = JSON.stringify(safe);

    return Response.json(
      original === encoded
        ? {}
        : {
            decision: "block",
            reason: `A project secret was redacted from the tool result.\n${isString(safe) ? safe : encoded}`,
          },
    );
  } catch {
    return Response.json({ decision: "block", reason: "The tool result could not be checked for project secrets." });
  }
}

function requestMatchesRoute(request: Request, route: ProtectedRoute): boolean {
  if (route.mode !== "native") return true;
  const accountHeader = request.headers.get("chatgpt-account-id");

  if (route.authMethod === "apikey") return accountHeader === null;

  if (route.authMethod === "chatgpt") {
    if (!accountHeader || !request.headers.get("authorization")) return false;

    if (route.chatgptAccountId && accountHeader !== route.chatgptAccountId) return false;

    return true;
  }

  return false;
}

async function respondToInference(request: Request, endpoint: string, thread: ProtectedThread) {
  return redactModelRequest(request, thread.route.upstream, endpoint, thread.guard.redact, async () => {
    // Read the durable marker after receiving the whole request. The worker commits
    // it before putting a value on disk, so a request with missing patterns fails closed.
    const marked = await thread.marked?.();

    if (
      thread.retired ||
      thread.authInvalidated ||
      !requestMatchesRoute(request, thread.route) ||
      (marked && !thread.guard.hasValues())
    )
      return false;

    if (endpoint === "responses" && thread.hookSeen) thread.guard.ready();

    return true;
  });
}

function findCurl(env: CodexAppServerLaunch["env"]): string | null {
  const path = envValue(env, "PATH") ?? "";

  if (process.platform === "win32") {
    const resolved = Bun.which("curl.exe", { PATH: path });

    return resolved && resolved.toLowerCase().endsWith(".exe") ? resolved : null;
  }

  return Bun.which("curl", { PATH: path });
}

function createRelayServer(
  hookPath: string,
  paths: ReadonlyMap<string, ProtectedThread>,
  native: ReadonlyMap<string, ProtectedThread>,
) {
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    fetch: (request) => {
      const url = new URL(request.url);

      if (url.pathname === hookPath && request.method === "POST") return respondToHook(request, native);

      const [, path, ...rest] = url.pathname.split("/");
      const thread = path ? paths.get(path) : undefined;
      const endpoint = rest.join("/");

      if (!thread?.nativeId) return new Response(null, { status: 404 });

      if (thread.route.mode === "native" && endpoint === "models")
        return proxyNativeModelsRequest(
          request,
          thread.route.upstream,
          () => !thread.retired && !thread.authInvalidated && requestMatchesRoute(request, thread.route),
        );

      if (!codexModelPath(endpoint)) return new Response(null, { status: 404 });

      return codexResponsesHttpFallback(request, endpoint) ?? respondToInference(request, endpoint, thread);
    },
  });
}

function threadOverrides(
  hookCommand: string,
  cwd: string,
  relayUrl: string,
  route: ProtectedRoute,
  inference: CodexAppServerLaunch["httpInference"],
) {
  const hookConfig = threadHookConfig(hookCommand, cwd);

  if (route.mode === "cliproxyapi" && inference) {
    return {
      ...hookConfig,
      [`model_providers.${inference.provider}.base_url`]: relayUrl,
      [`model_providers.${inference.provider}.model_catalog_url`]: new URL("models", inference.baseUrl).href,
    };
  }

  return {
    ...hookConfig,
    openai_base_url: relayUrl,
  };
}

type ProtectionContext = {
  readonly codex: CodexRouteRpc;
  readonly options: Pick<CodexThreadContext["options"], "profile">;
};

type ProtectionJournal = Pick<Journal["Service"], "hasProjectSecretHistory">;

function wantsThreadProtection(
  closed: boolean,
  ctx: ProtectionContext,
  spec: ThreadSpec,
  inference: CodexAppServerLaunch["httpInference"],
  nativeSupported: boolean,
) {
  const profile = ctx.options.profile(spec.providerProfileId);

  if (
    closed ||
    !spec.projectSecretsConfigured ||
    !spec.enableAgentBus ||
    spec.sandboxProfile ||
    spec.nativeSubagents ||
    !profile
  )
    return false;

  return profile.kind === "cliproxyapi"
    ? Boolean(inference && codexThreadProvider(profile).modelProvider === inference.provider)
    : profile.kind === "native" && nativeSupported;
}

// The hook runs before Codex accepts a completed tool result. The Responses
// relay protects the intermediate and error results which never reach it.
export function codexProjectSecretProtection(launch: CodexAppServerLaunch, userAgent: string) {
  const inference = launch.httpInference;
  const nativeSupported = Boolean(launch.nativeInference);
  const curl = findCurl(launch.env);

  if (
    (!inference && !nativeSupported) ||
    !curl ||
    !verifiedVersion(userAgent) ||
    egressProxyConfigured(launch.env) ||
    egressProxyConfigured(process.env) ||
    launch.command.some((argument) => /^hooks[.=]/.test(argument))
  )
    return undefined;
  const threads = new Map<string, ProtectedThread>();
  const paths = new Map<string, ProtectedThread>();
  const native = new Map<string, ProtectedThread>();
  const hookPath = `/${crypto.randomUUID()}/hook`;
  const server = createRelayServer(hookPath, paths, native);
  const hookCommand = formatHookCommand(curl, new URL(hookPath, server.url).href);
  let sawProjectSecret = false;
  let closed = false;

  const wantsProtection = (ctx: ProtectionContext, spec: ThreadSpec) =>
    wantsThreadProtection(closed, ctx, spec, inference, nativeSupported);

  const release = (threadId: string) => {
    const thread = threads.get(threadId);

    if (!thread) return;
    // An inference request may still be reading its body when the native session leaves this workspace.
    thread.retired = true;
    thread.guard.reset();
    threads.delete(threadId);
    paths.delete(thread.path);

    if (thread.nativeId) native.delete(thread.nativeId);
  };

  return {
    sawProjectSecret: () => sawProjectSecret,
    matches(ctx: ProtectionContext, spec: ThreadSpec, nativeId: string) {
      const thread = threads.get(spec.threadId);
      const active = thread?.nativeId === nativeId && !thread.retired && !thread.authInvalidated;

      return active === wantsProtection(ctx, spec);
    },
    bind(threadId: string, nativeId: string, journal: ProtectionJournal) {
      const thread = threads.get(threadId);

      if (!thread || thread.nativeId === nativeId) return;

      if (thread.nativeId) {
        native.delete(thread.nativeId);
        thread.guard.reset();
      }

      thread.hookSeen = false;
      thread.nativeId = nativeId;
      thread.marked = () => Effect.runPromise(journal.hasProjectSecretHistory(threadId, nativeId));
      native.set(nativeId, thread);
    },
    async config(ctx: ProtectionContext, spec: ThreadSpec) {
      if (!wantsProtection(ctx, spec)) return undefined;
      const profile = ctx.options.profile(spec.providerProfileId);

      if (!profile) return undefined;

      const route =
        profile.kind === "cliproxyapi" && inference
          ? await resolveProxyProtectedRoute(ctx.codex, inference)
          : profile.kind === "native" && nativeSupported
            ? await resolveNativeRouteFromAppServer(ctx.codex, spec.cwd, launch.env)
            : undefined;

      if (!route || closed) return undefined;

      const existing = threads.get(spec.threadId);

      if (
        existing &&
        (existing.retired || existing.authInvalidated || existing.route.upstream.href !== route.upstream.href)
      )
        release(spec.threadId);

      const thread: ProtectedThread = threads.get(spec.threadId) ?? {
        path: crypto.randomUUID(),
        guard: projectSecretGuard(spec.threadId),
        route,
        hookSeen: false,
        retired: false,
        authInvalidated: false,
      };

      thread.route = route;
      threads.set(spec.threadId, thread);
      paths.set(thread.path, thread);

      return threadOverrides(hookCommand, spec.cwd, new URL(thread.path, server.url).href, route, inference);
    },
    accountChanged() {
      for (const thread of threads.values()) {
        if (thread.route.mode !== "native") continue;
        thread.authInvalidated = true;
        thread.hookSeen = false;
        thread.guard.reset();
      }
    },
    reset(threadId: string) {
      const thread = threads.get(threadId);

      if (!thread) return;
      thread.guard.reset();
      thread.hookSeen = false;
    },
    retire(threadId: string, nativeId: string) {
      const thread = threads.get(threadId);

      if (thread?.nativeId === nativeId) {
        sawProjectSecret = true;
        thread.retired = true;
        thread.guard.reset();
      }
    },
    release,
    async close() {
      if (closed) return;
      closed = true;

      for (const thread of threads.values()) thread.guard.reset();
      threads.clear();
      paths.clear();
      native.clear();
      await server.stop(true);
    },
  };
}

function sessionFlagsConfigPaths(cwd?: string): string[] {
  if (process.platform !== "win32") return ["/<session-flags>/config.toml"];
  const paths = new Set([resolve("/<session-flags>/config.toml")]);
  const drive = cwd && /^([a-zA-Z]):[\\/]/.exec(cwd)?.[1]?.toUpperCase();

  if (drive) paths.add(`${drive}:\\<session-flags>\\config.toml`);

  return [...paths];
}

// Verified CLIs hash the normalized declaration as key-sorted JSON. Keep
// the declarations and trust in this thread's overrides, leaving other hooks alone.
function threadHookConfig(command: string, cwd?: string) {
  const hook = { async: false, command, timeout: 5, type: "command" };
  const hooks = [{ hooks: [hook] }];

  const hash = (event: string) =>
    `sha256:${Bun.CryptoHasher.hash("sha256", JSON.stringify({ event_name: event, hooks: [hook] }), "hex")}`;

  const sessionStartHash = hash("session_start");
  const postToolUseHash = hash("post_tool_use");
  const state: Record<string, { enabled: boolean; trusted_hash: string }> = {};

  for (const configPath of sessionFlagsConfigPaths(cwd)) {
    state[`${configPath}:session_start:0:0`] = { enabled: true, trusted_hash: sessionStartHash };
    state[`${configPath}:post_tool_use:0:0`] = { enabled: true, trusted_hash: postToolUseHash };
  }

  return {
    "hooks.SessionStart": hooks,
    "hooks.PostToolUse": hooks,
    "hooks.state": state,
  };
}

function egressProxyConfigured(env: CodexAppServerLaunch["env"]) {
  return Object.entries(env).some(([name, value]) => /^(?:http|https|all)_proxy$/i.test(name) && Boolean(value));
}

function verifiedVersion(agent: string) {
  return /^\S+\/(?:0\.164\.0|0\.172\.0|0\.174\.0)(?:\s|$)/.test(agent);
}

function formatHookCommand(curl: string, url: string) {
  if (process.platform === "win32")
    return `& ${powerShellQuote(curl)} -q --noproxy '*' --silent --fail --data-binary '@-' ${powerShellQuote(url)}`;

  return `${shellQuote(curl)} -q --noproxy '*' --silent --fail --data-binary @- ${shellQuote(url)}`;
}

function powerShellQuote(text: string) {
  return `'${text.replaceAll("'", "''")}'`;
}

function shellQuote(text: string) {
  return `'${text.replaceAll("'", "'\\''")}'`;
}
