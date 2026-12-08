import { expect, test } from "bun:test";
import { zstdCompressSync } from "node:zlib";
import { create } from "@bufbuild/protobuf";
import { Provider, ThreadSpecSchema } from "@canopy/contracts";
import { Effect } from "effect";
import { isString } from "../json.ts";
import { resolveProfiles } from "../profiles.ts";
import { CodexAppServerError, type CodexMethods } from "./app-server.ts";
import { codexAppServerLaunch } from "./launch.ts";
import { codexProjectSecretProtection, resolveNativeProtectedRoute } from "./project-secret-protection.ts";
import { resolveProxyProtectedRoute, type CodexRouteRpc } from "./project-secret-route.ts";
import { proxyNativeModelsRequest, redactModelRequest } from "./project-secret-transport.ts";

const profiles = resolveProfiles(
  [{ id: "fixture", kind: "cliproxyapi", baseUrl: "https://model.invalid", apiKey: "synthetic-marker" }],
  ["codex"],
);

const userAgent = "codex/0.174.0";

function launch(
  kind: "native" | "cliproxyapi",
  extraEnv: Record<string, string | undefined> = {},
  extraArgs: readonly string[] = [],
) {
  const profile = profiles.find((entry) => entry.resolved?.kind === kind)?.resolved;

  if (!profile) throw new Error(`Missing ${kind} test profile`);

  const baseEnv: Record<string, string | undefined> =
    process.platform === "win32"
      ? { Path: process.env["PATH"], ...extraEnv }
      : { PATH: process.env["PATH"], ...extraEnv };

  return codexAppServerLaunch([profile], baseEnv, undefined, undefined, undefined, {}, extraArgs);
}

test("Codex admits project secret protection for both CLIProxyAPI and native profiles", async () => {
  expect(
    Object.keys(process.env).some((name) => /^(http|https|all)_proxy$/i.test(name) && Boolean(process.env[name])),
  ).toBe(false);

  const proxyLaunch = launch("cliproxyapi");
  const nativeLaunch = launch("native");
  expect(proxyLaunch.httpInference).toBeDefined();
  expect(nativeLaunch.nativeInference).toBe(true);

  const proxy = codexProjectSecretProtection(proxyLaunch, userAgent);
  const native = codexProjectSecretProtection(nativeLaunch, userAgent);

  try {
    expect(proxy).toBeDefined();
    expect(native).toBeDefined();
  } finally {
    await proxy?.close();
    await native?.close();
  }
});

test("Codex refuses project secret protection on unverified versions, proxies, missing curl, or pre-set hooks", async () => {
  const cases = [
    codexProjectSecretProtection(launch("native"), "codex/0.163.0"),
    codexProjectSecretProtection(launch("cliproxyapi"), "codex/0.999.0"),
    codexProjectSecretProtection(launch("native", { Http_Proxy: "http://127.0.0.1:8888" }), userAgent),
    codexProjectSecretProtection(launch("cliproxyapi", { HTTPS_PROXY: "http://127.0.0.1:8888" }), userAgent),
    codexProjectSecretProtection(launch("native", { PATH: "", Path: "" }), userAgent),
    codexProjectSecretProtection(launch("native", {}, ["-c", "hooks.SessionStart=[]"]), userAgent),
  ];

  try {
    for (const protection of cases) expect(protection).toBeUndefined();
  } finally {
    for (const protection of cases) await protection?.close();
  }
});

test("native upstream resolution verifies auth mode, workspace routing, and managed requirements", () => {
  const unmanaged = { requirements: null };

  const baseConfig = {
    config: { model_provider: "openai", openai_base_url: null, chatgpt_base_url: "https://chatgpt.com/backend-api/" },
  };

  const apikeyAuth = { requiresOpenaiAuth: true, authMethod: "apikey" };
  const chatgptAuth = { requiresOpenaiAuth: true, authMethod: "chatgpt" };

  // Default API key -> https://api.openai.com/v1/
  expect(resolveNativeProtectedRoute(baseConfig, unmanaged, apikeyAuth, undefined, {})).toEqual({
    mode: "native",
    authMethod: "apikey",
    upstream: new URL("https://api.openai.com/v1/"),
  });

  // API key with OPENAI_BASE_URL env (case-insensitive on Windows)
  const envKey = process.platform === "win32" ? "OpenAI_Base_Url" : "OPENAI_BASE_URL";
  expect(
    resolveNativeProtectedRoute(baseConfig, unmanaged, apikeyAuth, undefined, {
      [envKey]: "https://gateway.example/v1",
    }),
  ).toEqual({
    mode: "native",
    authMethod: "apikey",
    upstream: new URL("https://gateway.example/v1/"),
  });

  // ChatGPT OAuth with regional workspace routing preserves verified backend origin and account id
  const regionalAccount = {
    account: { type: "chatgpt", email: "user@example.invalid", planType: "business" },
    workspaceRouting: {
      chatgptAccountId: "acct-eu-1",
      backendOrigin: "https://eu.chatgpt.com",
      accountRoutingOverride: "us",
    },
  };

  expect(resolveNativeProtectedRoute(baseConfig, unmanaged, chatgptAuth, regionalAccount, {})).toEqual({
    mode: "native",
    authMethod: "chatgpt",
    upstream: new URL("https://eu.chatgpt.com/backend-api/codex/"),
    chatgptAccountId: "acct-eu-1",
  });

  // ChatGPT OAuth without workspaceRouting (older verified build) uses /backend-api/codex/
  const legacyAccount = {
    account: { type: "chatgpt", email: "user@example.invalid", planType: "plus" },
    workspaceRouting: null,
  };

  expect(resolveNativeProtectedRoute(baseConfig, unmanaged, chatgptAuth, legacyAccount, {})).toEqual({
    mode: "native",
    authMethod: "chatgpt",
    upstream: new URL("https://chatgpt.com/backend-api/codex/"),
  });

  // Explicit openai_base_url routes both API key and ChatGPT OAuth directly
  const explicitOpenai = {
    config: { model_provider: "openai", openai_base_url: "http://127.0.0.1:4321/v1", chatgpt_base_url: null },
  };

  expect(resolveNativeProtectedRoute(explicitOpenai, unmanaged, chatgptAuth, undefined, {})).toEqual({
    mode: "native",
    authMethod: "chatgpt",
    upstream: new URL("http://127.0.0.1:4321/v1/"),
  });

  // Fail closed cases: missing account read for ChatGPT, mismatched explicit chatgpt_base_url origin,
  // non-backend-api custom chatgpt_base_url, managed restrictions, unauthenticated, or unsafe URLs
  expect(resolveNativeProtectedRoute(baseConfig, unmanaged, chatgptAuth, undefined, {})).toBeUndefined();
  expect(
    resolveNativeProtectedRoute(baseConfig, unmanaged, chatgptAuth, { account: { type: "apiKey" } }, {}),
  ).toBeUndefined();
  expect(
    resolveNativeProtectedRoute(
      {
        config: {
          model_provider: "openai",
          openai_base_url: null,
          chatgpt_base_url: "https://other.example/backend-api/",
        },
        origins: { chatgpt_base_url: {} },
      },
      unmanaged,
      chatgptAuth,
      regionalAccount,
      {},
    ),
  ).toBeUndefined();
  expect(
    resolveNativeProtectedRoute(
      {
        config: { model_provider: "openai", openai_base_url: null, chatgpt_base_url: "https://custom.example/api" },
      },
      unmanaged,
      chatgptAuth,
      legacyAccount,
      {},
    ),
  ).toBeUndefined();
  expect(
    resolveNativeProtectedRoute(
      baseConfig,
      { requirements: { enforceResidency: "us" } },
      chatgptAuth,
      regionalAccount,
      {},
    ),
  ).toBeUndefined();
  expect(
    resolveNativeProtectedRoute(
      baseConfig,
      { requirements: { allowManagedHooksOnly: true } },
      apikeyAuth,
      undefined,
      {},
    ),
  ).toBeUndefined();
  expect(
    resolveNativeProtectedRoute(
      baseConfig,
      { requirements: { chatgptBaseUrl: "https://chatgpt.com/backend-api/" } },
      chatgptAuth,
      regionalAccount,
      {},
    ),
  ).toBeUndefined();
  expect(
    resolveNativeProtectedRoute(baseConfig, { requirements: { network: {} } }, apikeyAuth, undefined, {}),
  ).toBeUndefined();
  expect(
    resolveNativeProtectedRoute(baseConfig, unmanaged, { requiresOpenaiAuth: true, authMethod: null }, undefined, {}),
  ).toBeUndefined();
  expect(
    resolveNativeProtectedRoute(baseConfig, unmanaged, apikeyAuth, undefined, {
      OPENAI_BASE_URL: "http://remote.example/v1",
    }),
  ).toBeUndefined();
});

test("inference transport decodes bounded zstd, rejects unsupported encodings, and restricts native models lookups", async () => {
  const seen: Array<{
    method: string;
    path: string;
    encoding: string | null;
    body: string;
    headers: Record<string, string>;
  }> = [];

  const upstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      seen.push({
        method: request.method,
        path: url.pathname + url.search,
        encoding: request.headers.get("content-encoding"),
        body: await request.text(),
        headers: Object.fromEntries(request.headers.entries()),
      });

      return Response.json({ ok: true });
    },
  });

  try {
    const upstreamBase = new URL("/v1/", upstream.url);
    const secret = "SYNTHETIC_ZSTD_SECRET";
    const compressed = zstdCompressSync(Buffer.from(JSON.stringify({ input: [{ text: `prefix ${secret} suffix` }] })));

    const zstdResponse = await redactModelRequest(
      new Request("http://127.0.0.1/t/responses", {
        method: "POST",
        headers: { "content-type": "application/json", "content-encoding": "zstd" },
        body: compressed,
      }),
      upstreamBase,
      "responses",
      (text) => text.split(secret).join("[REDACTED]"),
      async () => true,
    );

    expect(zstdResponse.status).toBe(200);
    expect(seen[0]).toMatchObject({
      method: "POST",
      path: "/v1/responses",
      encoding: null,
      body: '{"input":[{"text":"prefix [REDACTED] suffix"}]}',
    });

    const gzipResponse = await redactModelRequest(
      new Request("http://127.0.0.1/t/responses", {
        method: "POST",
        headers: { "content-type": "application/json", "content-encoding": "gzip" },
        body: "{}",
      }),
      upstreamBase,
      "responses",
      (text) => text,
      async () => true,
    );

    expect(gzipResponse.status).toBe(415);

    const malformedZstd = await redactModelRequest(
      new Request("http://127.0.0.1/t/responses", {
        method: "POST",
        headers: { "content-type": "application/json", "content-encoding": "zstd" },
        body: new Uint8Array([1, 2, 3, 4]),
      }),
      upstreamBase,
      "responses",
      (text) => text,
      async () => true,
    );

    expect(malformedZstd.status).toBe(400);

    // Valid native models lookup forwards only allowlisted headers and bounded client_version
    const modelsOk = await proxyNativeModelsRequest(
      new Request("http://127.0.0.1/t/models?client_version=0.174.0", {
        method: "GET",
        headers: { authorization: "Bearer synthetic", "x-custom-secret": secret },
      }),
      upstreamBase,
      () => true,
    );

    expect(modelsOk.status).toBe(200);
    expect(seen[1]?.path).toBe("/v1/models?client_version=0.174.0");
    expect(seen[1]?.headers["authorization"]).toBe("Bearer synthetic");
    expect(seen[1]?.headers["x-custom-secret"]).toBeUndefined();

    // Invalid query params or non-empty body on models lookup are refused
    expect(
      (
        await proxyNativeModelsRequest(
          new Request("http://127.0.0.1/t/models?client_version=0.174.0&leak=secret"),
          upstreamBase,
          () => true,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await proxyNativeModelsRequest(
          new Request("http://127.0.0.1/t/models?client_version=bad%20value"),
          upstreamBase,
          () => true,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await proxyNativeModelsRequest(
          new Request("http://127.0.0.1/t/models?client_version=0.174.0", {
            method: "GET",
            headers: { "content-length": "5" },
          }),
          upstreamBase,
          () => true,
        )
      ).status,
    ).toBe(404);
  } finally {
    await upstream.stop(true);
  }
});

test("CLIProxyAPI requirements check fails closed on RPC error, malformed payload, or managed hook restrictions", async () => {
  const inference = { provider: "canopy_fixture", baseUrl: new URL("https://model.invalid/v1/") };

  const fakeCodex = (
    handler: () => Effect.Effect<CodexMethods["configRequirements/read"]["result"], CodexAppServerError>,
  ): CodexRouteRpc => ({
    request: <M extends keyof CodexMethods>(_method: M) =>
      handler() as Effect.Effect<CodexMethods[M]["result"], CodexAppServerError>,
  });

  expect(
    await resolveProxyProtectedRoute(
      fakeCodex(() => Effect.succeed({ requirements: null, supportsIndependentSpeedModes: true })),
      inference,
    ),
  ).toEqual({ mode: "cliproxyapi", upstream: inference.baseUrl });

  expect(
    await resolveProxyProtectedRoute(
      fakeCodex(() =>
        Effect.fail(
          new CodexAppServerError({
            method: "configRequirements/read",
            message: "method not found",
            code: -32601,
          }),
        ),
      ),
      inference,
    ),
  ).toBeUndefined();

  expect(
    await resolveProxyProtectedRoute(
      fakeCodex(() => Effect.succeed({} as CodexMethods["configRequirements/read"]["result"])),
      inference,
    ),
  ).toBeUndefined();

  expect(
    await resolveProxyProtectedRoute(
      fakeCodex(() =>
        Effect.succeed({
          supportsIndependentSpeedModes: true,
          requirements: { allowManagedHooksOnly: true } as NonNullable<
            CodexMethods["configRequirements/read"]["result"]["requirements"]
          >,
        }),
      ),
      inference,
    ),
  ).toBeUndefined();

  expect(
    await resolveProxyProtectedRoute(
      fakeCodex(() =>
        Effect.succeed({
          supportsIndependentSpeedModes: true,
          requirements: { modelProvider: "openai" } as NonNullable<
            CodexMethods["configRequirements/read"]["result"]["requirements"]
          >,
        }),
      ),
      inference,
    ),
  ).toBeUndefined();
});

test("accountChanged invalidates an active native relay path and allocates a fresh path on reconfigure", async () => {
  let upstreamHits = 0;

  const upstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      upstreamHits++;

      return Response.json({ ok: true });
    },
  });

  const nativeProfile = profiles.find((entry) => entry.resolved?.kind === "native")!.resolved!;
  const protection = codexProjectSecretProtection(launch("native"), userAgent)!;

  const fakeCodex: CodexRouteRpc = {
    request: <M extends keyof CodexMethods>(method: M) => {
      if (method === "config/read")
        return Effect.succeed({
          config: { model_provider: "openai", openai_base_url: `${upstream.url.origin}/v1`, chatgpt_base_url: null },
        } as CodexMethods[M]["result"]);

      if (method === "configRequirements/read")
        return Effect.succeed({ requirements: null } as CodexMethods[M]["result"]);

      if (method === "getAuthStatus")
        return Effect.succeed({ requiresOpenaiAuth: true, authMethod: "apikey" } as CodexMethods[M]["result"]);

      return Effect.fail(new CodexAppServerError({ method, message: "unexpected" }));
    },
  };

  const ctx = {
    codex: fakeCodex,
    options: { profile: () => nativeProfile },
  };

  const spec = create(ThreadSpecSchema, {
    threadId: crypto.randomUUID(),
    provider: Provider.CODEX,
    cwd: process.cwd(),
    enableAgentBus: true,
    projectSecretsConfigured: true,
  });

  const fakeJournal = {
    hasProjectSecretHistory: () => Effect.succeed(false),
  };

  try {
    const first = await protection.config(ctx, spec);
    const firstUrl = first && "openai_base_url" in first ? first.openai_base_url : undefined;
    expect(isString(firstUrl)).toBe(true);

    if (!isString(firstUrl)) throw new Error("expected openai_base_url");
    const nativeId = crypto.randomUUID();
    protection.bind(spec.threadId, nativeId, fakeJournal);
    expect(protection.matches(ctx, spec, nativeId)).toBe(true);

    // Pause request body until accountChanged() fires mid-request.
    const releaseBody = Promise.withResolvers<void>();

    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(new TextEncoder().encode('{"input":'));
        await releaseBody.promise;
        controller.enqueue(new TextEncoder().encode("[]}"));
        controller.close();
      },
    });

    const inflight = fetch(`${firstUrl}/responses`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });

    protection.accountChanged();
    expect(protection.matches(ctx, spec, nativeId)).toBe(false);
    releaseBody.resolve();
    expect((await inflight).status).toBe(409);
    expect(upstreamHits).toBe(0);

    // Reconfiguring allocates a new loopback path and retires the old path.
    const second = await protection.config(ctx, spec);
    const secondUrl = second && "openai_base_url" in second ? second.openai_base_url : undefined;
    expect(isString(secondUrl)).toBe(true);
    expect(secondUrl).not.toBe(firstUrl);

    const oldAfterRotate = await fetch(`${firstUrl}/responses`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input: [] }),
    });

    expect(oldAfterRotate.status).toBe(404);
    expect(upstreamHits).toBe(0);
  } finally {
    await protection.close();
    await upstream.stop(true);
  }
});
