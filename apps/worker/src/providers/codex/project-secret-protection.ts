import type { ThreadSpec } from "@canopy/contracts";
import { Effect, Exit, Schema } from "effect";
import type { Journal } from "../../journal/index.ts";
import {
  bindProjectSecretFileMasks,
  projectSecretGuard,
  projectSecretValues,
  secretPatterns,
  redactSecretText,
  type ProjectSecretFileMasks,
} from "../../runtime/project-secret-guard.ts";
import { projectSecretReplay } from "./project-secret-replay.ts";
import { isString } from "../json.ts";
import { codexThreadProvider, type CodexAppServerLaunch } from "./launch.ts";
import {
  codexModelPath,
  codexResponsesHttpFallback,
  filteredTurn,
  proxyNativeModelsRequest,
  redactCodexJson,
  redactModelRequest,
  responsesBody,
  secretRelayTransport,
} from "./project-secret-transport.ts";
import { projectSecretHooks } from "./project-secret-hooks.ts";
import {
  resolveNativeRouteFromAppServer,
  resolveProxyProtectedRoute,
  type ProtectedRoute,
} from "./project-secret-route.ts";
import type { CodexThreadContext } from "./thread-types.ts";

const HookInput = Schema.Struct({
  hook_event_name: Schema.Literals(["SessionStart", "PostToolUse"]),
  session_id: Schema.String,
  tool_response: Schema.optionalKey(Schema.Json),
});

interface ProtectedThread {
  readonly path: string;
  readonly route: ProtectedRoute;
  routeKey: string;
  guard: ReturnType<typeof projectSecretGuard>;
  readonly fileMasks: ProjectSecretFileMasks;
  nativeId?: string;
  journal?: Journal["Service"];
  readonly threadId: string;
  replay?: ReturnType<typeof projectSecretReplay>;
  unbindFileMasks?: () => void;
  hookSeen: boolean;
  matchesHook?: ReturnType<typeof projectSecretHooks>["matches"];
  turn: ReturnType<typeof filteredTurn>;
  retired: boolean;
  accountChanged: boolean;
}

async function respondToHook(request: Request, native: ReadonlyMap<string, ProtectedThread>) {
  try {
    const payload = Schema.decodeUnknownSync(HookInput)(await request.json());
    const thread = native.get(payload.session_id);

    if (!thread || thread.retired || thread.accountChanged) return Response.json({});

    if (payload.hook_event_name === "SessionStart") {
      thread.hookSeen = true;

      return Response.json({});
    }

    if (payload.tool_response === undefined) return Response.json({});
    const original = JSON.stringify(payload.tool_response);
    const safe = redactCodexJson(payload.tool_response, thread.guard.snapshotRedactor(thread.fileMasks.values));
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

const FEDRAMP_API = new URL("https://gov.api.openai.com/v1/");

function admittedUpstream(thread: ProtectedThread, headers: Headers): URL | undefined {
  if (thread.retired || thread.accountChanged) return;

  const route = thread.route;

  if (route.mode === "cliproxyapi") return route.upstream;

  const token = /^Bearer ([^\s,]+)$/i.exec(headers.get("authorization") ?? "")?.[1];

  if (!token) return;
  const account = headers.get("chatgpt-account-id");

  if (route.authMethod === "chatgpt") return account && account === route.chatgptAccountId ? route.upstream : undefined;

  if (route.authMethod !== "apikey" || account !== null) return;

  return route.apiKeyDefault && (token.startsWith("sk-proj-fedramp-") || token.startsWith("sk-svcacct-fedramp-"))
    ? FEDRAMP_API
    : route.upstream;
}

async function respondToInference(request: Request, endpoint: string, thread: ProtectedThread) {
  const { nativeId, journal, threadId, guard } = thread;

  return redactModelRequest(
    request,
    endpoint,
    async (body) => {
      if (!journal || !nativeId || thread.guard !== guard) return;

      if (endpoint === "responses" && (request.headers.get("thread-id") !== nativeId || !responsesBody(body))) {
        guard.reset();

        return;
      }

      const fileHistory = await Effect.runPromise(journal.hasProjectSecretFileHistory(threadId, nativeId));

      if (thread.nativeId !== nativeId || thread.retired || thread.accountChanged || thread.guard !== guard) return;
      const patterns = secretPatterns([...projectSecretValues(threadId), ...thread.fileMasks.values]);
      const redact = (text: string) => redactSecretText(text, patterns);

      if (!fileHistory) return redactCodexJson(body, redact);
      thread.replay ??= projectSecretReplay(journal, threadId, nativeId, !thread.fileMasks.values.size);

      return redactCodexJson(thread.replay.filter(body, patterns, redact), redact);
    },
    (headers) => {
      if (thread.nativeId !== nativeId || thread.guard !== guard) return;
      const upstream = admittedUpstream(thread, headers);

      if (upstream && endpoint === "responses" && thread.hookSeen && thread.turn.observe(headers)) guard.ready();

      return upstream;
    },
    () => thread.replay?.observe?.(),
  );
}

function startSecretRelay(paths: ReadonlyMap<string, ProtectedThread>, native: ReadonlyMap<string, ProtectedThread>) {
  const hookPath = `/${crypto.randomUUID()}/hook`;

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);

      if (pathname === hookPath && request.method === "POST") return respondToHook(request, native);

      const [, path, ...rest] = pathname.split("/");
      const thread = path ? paths.get(path) : undefined;
      const endpoint = rest.join("/");

      if (!thread?.nativeId) return new Response(null, { status: 404 });

      if (thread.route.mode === "native" && endpoint === "models")
        return proxyNativeModelsRequest(request, (headers) => admittedUpstream(thread, headers));

      if (!codexModelPath(endpoint)) return new Response(null, { status: 404 });

      return codexResponsesHttpFallback(request, endpoint) ?? respondToInference(request, endpoint, thread);
    },
  });

  return { server, hookPath };
}

function protectedSessions() {
  const threads = new Map<string, ProtectedThread>();
  const paths = new Map<string, ProtectedThread>();
  const native = new Map<string, ProtectedThread>();
  let sawProjectSecret = false;
  let closed = false;

  const release = (threadId: string, thread = threads.get(threadId)) => {
    if (!thread) return;
    // An inference request may still be reading its body when the native session leaves this workspace.
    thread.retired = true;

    if (threads.get(threadId) === thread) {
      thread.guard.reset();
      threads.delete(threadId);
    }

    discardFileMasks(thread);
    paths.delete(thread.path);

    if (thread.nativeId) native.delete(thread.nativeId);
  };

  function discardFileMasks(thread: ProtectedThread) {
    sawProjectSecret ||= thread.fileMasks.values.size > 0 || !!thread.replay;
    delete thread.replay;
    thread.unbindFileMasks?.();
    thread.fileMasks.values.clear();
    thread.fileMasks.paths.clear();
  }

  return {
    paths,
    native,
    get: (threadId: string) => threads.get(threadId),
    shellHooks(threadId: string, nativeId: string) {
      const thread = threads.get(threadId);
      const matches = thread?.matchesHook;

      if (!thread || !matches) return;

      return {
        matches,
        current: () =>
          threads.get(threadId) === thread &&
          thread.matchesHook === matches &&
          thread.nativeId === nativeId &&
          !thread.accountChanged &&
          thread.guard.isReady(),
      };
    },
    isClosed: () => closed,
    sawProjectSecret: () => sawProjectSecret,
    accountChanged() {
      for (const thread of paths.values()) {
        if (thread.route.mode !== "native") continue;
        thread.accountChanged = true;
        thread.hookSeen = false;
        thread.guard.reset();
      }
    },
    bind(threadId: string, nativeId: string, journal: Journal["Service"]) {
      const thread = threads.get(threadId);

      if (!thread || thread.nativeId === nativeId) return;

      if (thread.nativeId) {
        native.delete(thread.nativeId);
        thread.guard.reset();
        discardFileMasks(thread);
      }

      thread.hookSeen = false;
      thread.turn = filteredTurn();
      thread.nativeId = nativeId;
      thread.journal = journal;
      thread.unbindFileMasks = bindProjectSecretFileMasks(threadId, thread.fileMasks);
      native.set(nativeId, thread);
    },
    install(threadId: string, route: ProtectedRoute, routeKey: string) {
      const thread: ProtectedThread = {
        threadId,
        path: crypto.randomUUID(),
        route,
        routeKey,
        guard: projectSecretGuard(threadId),
        fileMasks: { values: new Set<string>(), paths: new Set<string>() },
        hookSeen: false,
        turn: filteredTurn(),
        retired: false,
        accountChanged: false,
      };

      threads.set(threadId, thread);
      paths.set(thread.path, thread);

      return thread;
    },
    reset(threadId: string) {
      const thread = threads.get(threadId);

      if (!thread) return;
      thread.guard.reset();
      thread.hookSeen = false;
      thread.turn = filteredTurn();
    },
    replaceRoute<A, E, R>(threadId: string, run: Effect.Effect<A, E, R>) {
      return Effect.acquireUseRelease(
        Effect.sync(() => {
          const previous = threads.get(threadId);

          if (!previous?.fileMasks.values.size && !previous?.replay) return undefined;
          // A replacement gets a distinct relay URL. Keep the old URL and masks until the replacement succeeds.
          threads.delete(threadId);

          return previous;
        }),
        () => run,
        (previous, exit) =>
          Effect.sync(() => {
            if (!previous) return;

            if (closed || Exit.isSuccess(exit)) release(threadId, previous);
            else {
              release(threadId);
              previous.guard = projectSecretGuard(threadId);
              threads.set(threadId, previous);
            }
          }),
      );
    },
    release,
    close() {
      closed = true;

      for (const threadId of threads.keys()) release(threadId);
    },
  };
}

type ProtectionContext = {
  readonly codex: Pick<CodexThreadContext["codex"], "request">;
  readonly options: Pick<CodexThreadContext["options"], "profile">;
};

type SecretTransport = NonNullable<ReturnType<typeof secretRelayTransport>>;

function routeChoice(ctx: ProtectionContext, spec: ThreadSpec, transport: SecretTransport, retained: boolean) {
  if (
    (!retained && (!spec.projectSecretsConfigured || !spec.enableAgentBus || !transport.client)) ||
    spec.sandboxProfile ||
    spec.nativeSubagents
  )
    return undefined;
  const profile = ctx.options.profile(spec.providerProfileId);
  const inference = transport.inference;

  if (profile?.kind === "cliproxyapi" && inference && codexThreadProvider(profile).modelProvider === inference.provider)
    return { mode: "cliproxyapi" as const, inference };

  if (profile?.kind === "native" && transport.nativeInference) return { mode: "native" as const };

  return undefined;
}

function sameRoute(previous: ProtectedRoute, next: ProtectedRoute): boolean {
  return (
    previous.mode === next.mode &&
    previous.upstream.href === next.upstream.href &&
    previous.authMethod === next.authMethod &&
    previous.apiKeyDefault === next.apiKeyDefault &&
    previous.chatgptAccountId === next.chatgptAccountId
  );
}

// The hook filters completed tool results. The relay filters intermediate output and replayed history.
export function codexProjectSecretProtection(launch: CodexAppServerLaunch, userAgent: string) {
  const transport = secretRelayTransport(launch);

  if (!transport) return undefined;
  const { client } = transport;
  const sessions = protectedSessions();
  const refused = new Map<string, string>();
  const { server, hookPath } = startSecretRelay(sessions.paths, sessions.native);
  const hookUrl = new URL(hookPath, server.url).href;
  let accountGeneration = 0;

  const choose = (ctx: ProtectionContext, spec: ThreadSpec, fileHistory: boolean) =>
    routeChoice(ctx, spec, transport, fileHistory || Boolean(sessions.get(spec.threadId)?.fileMasks.values.size));

  const keyOf = (spec: ThreadSpec, mode: ProtectedRoute["mode"]) =>
    JSON.stringify([
      spec.providerProfileId,
      spec.cwd,
      spec.enableAgentBus,
      mode,
      mode === "native" ? accountGeneration : 0,
    ]);

  async function config(
    ctx: ProtectionContext,
    spec: ThreadSpec,
    signal: AbortSignal,
    creating = false,
    fileHistory = false,
  ) {
    const choice = choose(ctx, spec, fileHistory);

    if (!choice || sessions.isClosed()) {
      refused.delete(spec.threadId);

      return undefined;
    }

    const resolve = () =>
      choice.mode === "native"
        ? resolveNativeRouteFromAppServer(ctx.codex, spec.cwd, userAgent)
        : resolveProxyProtectedRoute(ctx.codex, choice.inference);

    let key = keyOf(spec, choice.mode);
    let resolved = await resolve();

    // The first OAuth discovery can itself trigger account/updated. Confirm the
    // new generation before creating a thread, without reusing the stale result.
    if ((creating || fileHistory) && !signal.aborted && !sessions.isClosed() && key !== keyOf(spec, choice.mode)) {
      key = keyOf(spec, choice.mode);
      resolved = await resolve();
    }

    const route = key === keyOf(spec, choice.mode) ? resolved : undefined;
    const previous = sessions.get(spec.threadId);

    if (signal.aborted || sessions.isClosed()) return undefined;

    const keep =
      previous && route && !previous.accountChanged && sameRoute(previous.route, route) ? previous : undefined;

    if (!route) {
      // Avoid retrying a refused route for every turn. Account changes invalidate the key.
      if (key === keyOf(spec, choice.mode)) refused.set(spec.threadId, key);

      return undefined;
    }

    if (previous && !keep) previous.guard.reset();
    const thread = keep ?? sessions.install(spec.threadId, route, key);

    if (previous && !keep) {
      if (fileHistory && previous.nativeId === spec.providerThreadId) {
        for (const value of previous.fileMasks.values) thread.fileMasks.values.add(value);

        for (const path of previous.fileMasks.paths) thread.fileMasks.paths.add(path);

        if (previous.replay) thread.replay = previous.replay;
      }

      sessions.release(spec.threadId, previous);
    }

    thread.routeKey = key;
    refused.delete(spec.threadId);
    const relayUrl = new URL(thread.path, server.url).href;
    const installed = client && spec.enableAgentBus ? projectSecretHooks(client, hookUrl, spec.cwd) : undefined;

    if (installed) thread.matchesHook = installed.matches;
    else delete thread.matchesHook;

    return choice.mode === "native"
      ? { ...installed?.config, openai_base_url: relayUrl }
      : {
          ...installed?.config,
          [`model_providers.${choice.inference.provider}.base_url`]: relayUrl,
          [`model_providers.${choice.inference.provider}.model_catalog_url`]: new URL("models", route.upstream).href,
        };
  }

  return {
    sawProjectSecret: sessions.sawProjectSecret,
    shellHooks: sessions.shellHooks,
    matches(ctx: ProtectionContext, spec: ThreadSpec, nativeId: string, fileHistory: boolean) {
      const thread = sessions.get(spec.threadId);
      const choice = choose(ctx, spec, fileHistory);

      if (!choice) return !thread;
      const key = keyOf(spec, choice.mode);

      return thread
        ? thread.nativeId === nativeId && !thread.accountChanged && key === thread.routeKey
        : refused.get(spec.threadId) === key;
    },
    config,
    // Keep masks and the session hook, but never reuse a previous turn's proof of routing.
    beginTurn(threadId: string, nativeId: string, turnId: string) {
      const thread = sessions.get(threadId);

      if (!thread || thread.nativeId !== nativeId || thread.accountChanged) return;
      thread.guard.reset();

      if (thread.turn.begin(turnId) && thread.hookSeen) thread.guard.ready();
    },
    bind: sessions.bind,
    reset: sessions.reset,
    replaceRoute: sessions.replaceRoute,
    release: sessions.release,
    accountChanged() {
      accountGeneration++;
      sessions.accountChanged();
    },
    async close() {
      if (sessions.isClosed()) return;
      sessions.close();
      refused.clear();
      await server.stop(true);
    },
  };
}
