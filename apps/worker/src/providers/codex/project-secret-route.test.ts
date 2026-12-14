import { expect, test } from "bun:test";
import type { JsonValue } from "@canopy/domain";
import { Effect } from "effect";
import { type CodexAppServer, CodexAppServerError, type CodexMethods } from "./app-server.ts";
import { resolveNativeRouteFromAppServer, resolveProxyProtectedRoute } from "./project-secret-route.ts";

type Replies = Partial<Record<keyof CodexMethods, JsonValue | undefined>>;

type Request = CodexAppServer["Service"]["request"];

const cwd = "/fixture/worktree";
const versions = ["0.164.0", "0.172.0", "0.174.0", "0.177.4"];
const accountId = "fixture-workspace-id";
const config = { model_provider: "openai" };

const workspace = {
  backendOrigin: "https://eu.chatgpt.com",
  chatgptAccountId: accountId,
  accountRoutingOverride: "NO_CONSTRAINT",
};

const oauthAccount = {
  requiresOpenaiAuth: true,
  account: { type: "chatgpt" },
  workspaceRouting: workspace,
};

const apiAccount = {
  requiresOpenaiAuth: true,
  account: { type: "apiKey" },
  workspaceRouting: null,
};

const oauth: Replies = {
  "config/read": { config },
  "configRequirements/read": { requirements: null },
  getAuthStatus: { requiresOpenaiAuth: true, authMethod: "chatgpt", authToken: null },
  "account/read": oauthAccount,
};

const apiKey: Replies = {
  ...oauth,
  getAuthStatus: { requiresOpenaiAuth: true, authMethod: "apikey", authToken: null },
  "account/read": apiAccount,
};

function fixture(replies: Replies) {
  const calls: Array<readonly [keyof CodexMethods, CodexMethods[keyof CodexMethods]["params"]]> = [];

  const request: Request = <M extends keyof CodexMethods>(method: M, params: CodexMethods[M]["params"]) => {
    calls.push([method, params]);
    const reply = replies[method];

    if (reply === undefined) return Effect.fail(new CodexAppServerError({ method, message: "Synthetic RPC failure" }));

    // SAFETY: this fixture simulates the RPC JSON boundary, including intentionally malformed wire replies.
    return Effect.succeed(reply as CodexMethods[M]["result"]);
  };

  return { calls, request };
}

function native(replies: Replies, version = "0.174.0") {
  return resolveNativeRouteFromAppServer(fixture(replies), cwd, `canopy-worker/${version} (Windows)`);
}

test("native routing reads the effective cwd config and binds verified OAuth to the discovered workspace", async () => {
  const app = fixture(oauth);

  expect(await resolveNativeRouteFromAppServer(app, cwd, "canopy-worker/0.174.0 (Windows)")).toEqual({
    mode: "native",
    authMethod: "chatgpt",
    upstream: new URL("https://eu.chatgpt.com/backend-api/codex/"),
    chatgptAccountId: accountId,
  });
  expect(app.calls).toEqual([
    ["config/read", { cwd }],
    ["configRequirements/read", null],
    ["getAuthStatus", { includeToken: false, refreshToken: false }],
    ["account/read", { refreshToken: false }],
  ]);
});

test("every supported version refuses OAuth when workspace routing is absent, restricted or unreadable", async () => {
  const incomplete = { requiresOpenaiAuth: true, account: oauthAccount.account };
  const effective = { config: { ...config, openai_base_url: "https://eu.chatgpt.com/backend-api/codex" } };

  const invalidAccounts = [
    undefined,
    incomplete,
    { ...incomplete, workspaceRouting: null },
    { ...oauthAccount, workspaceRouting: { ...workspace, chatgptAccountId: "" } },
    { ...oauthAccount, workspaceRouting: { ...workspace, chatgptAccountId: "workspace one" } },
    { ...oauthAccount, workspaceRouting: { ...workspace, accountRoutingOverride: "us" } },
    apiAccount,
  ];

  for (const version of versions)
    for (const account of invalidAccounts)
      expect(await native({ ...oauth, "config/read": effective, "account/read": account }, version)).toBeUndefined();
});

test("OAuth checks both discovery and upstream before routing", async () => {
  const remoteLookalike = "https://eu.chatgpt.com.example.invalid";
  const bootstrap = "https://eu.chatgpt.com/backend-api";

  const cases: ReadonlyArray<readonly [string | null, string | null, string]> = [
    [remoteLookalike + "/backend-api", null, "https://eu.chatgpt.com"],
    ["https://chatgpt.com/backend-api", null, remoteLookalike],
    [bootstrap, "https://api.openai.com/v1", "https://eu.chatgpt.com"],
    [bootstrap, null, "https://eu.chatgpt.com:8443"],
    [bootstrap, null, "https://eu.chatgpt.com/path"],
    [bootstrap, null, "https://us.chatgpt.com"],
    ["http://127.0.0.1:8000/backend-api", null, "https://eu.chatgpt.com"],
    ["http://127.0.0.1:8000/backend-api", "http://127.0.0.1:8000/v1", "https://127.0.0.1:8001"],
    ["http://127.0.0.1:8000/backend-api", "http://127.0.0.1:8001/v1", "https://127.0.0.1:8001"],
  ];

  for (const [chatgpt_base_url, openai_base_url, backendOrigin] of cases)
    expect(
      await native({
        ...oauth,
        "config/read": { config: { ...config, chatgpt_base_url, openai_base_url } },
        "account/read": { ...oauthAccount, workspaceRouting: { ...workspace, backendOrigin } },
      }),
    ).toBeUndefined();

  const explicit = "https://eu.chatgpt.com/backend-api/codex";

  expect(await native({ ...oauth, "config/read": { config: { ...config, openai_base_url: explicit } } })).toEqual({
    mode: "native",
    authMethod: "chatgpt",
    upstream: new URL(`${explicit}/`),
    chatgptAccountId: accountId,
  });
});

test("an explicit numeric-loopback OAuth route requires discovery on the same host and port", async () => {
  const origin = "http://127.0.0.1:8000";

  expect(
    await native({
      ...oauth,
      "config/read": {
        config: { ...config, chatgpt_base_url: `${origin}/backend-api`, openai_base_url: `${origin}/v1` },
      },
      "account/read": { ...oauthAccount, workspaceRouting: { ...workspace, backendOrigin: "https://127.0.0.1:8000" } },
    }),
  ).toEqual({ mode: "native", authMethod: "chatgpt", upstream: new URL(`${origin}/v1/`), chatgptAccountId: accountId });
});

test("API-key routing ignores the environment and marks only newer implicit endpoints for FedRAMP selection", async () => {
  const saved = process.env["OPENAI_BASE_URL"];
  process.env["OPENAI_BASE_URL"] = "https://wrong.example.invalid/v1";

  try {
    expect(await native(apiKey, "0.164.0")).toEqual({
      mode: "native",
      authMethod: "apikey",
      upstream: new URL("https://api.openai.com/v1/"),
    });

    for (const version of versions.slice(1))
      expect(await native(apiKey, version)).toEqual({
        mode: "native",
        authMethod: "apikey",
        upstream: new URL("https://api.openai.com/v1/"),
        apiKeyDefault: true,
      });
  } finally {
    if (saved === undefined) delete process.env["OPENAI_BASE_URL"];
    else process.env["OPENAI_BASE_URL"] = saved;
  }
});

test("API-key routing accepts explicit known endpoints declared by Codex and requires a matching account", async () => {
  const loopback = "http://[::1]:8000/v1";
  const effective = { config: { ...config, openai_base_url: loopback } };

  for (const version of versions)
    expect(await native({ ...apiKey, "config/read": effective }, version)).toEqual({
      mode: "native",
      authMethod: "apikey",
      upstream: new URL(`${loopback}/`),
    });

  const official = "https://api.openai.com/v1/";

  expect(await native({ ...apiKey, "config/read": { config: { ...config, openai_base_url: official } } })).toEqual({
    mode: "native",
    authMethod: "apikey",
    upstream: new URL(official),
  });

  expect(await native({ ...apiKey, "config/read": effective, "account/read": undefined })).toBeUndefined();
  expect(await native({ ...apiKey, "config/read": effective, "account/read": oauthAccount })).toBeUndefined();
  expect(await native({ ...apiKey, "config/read": effective }, "0.175.0")).toBeUndefined();

  for (const openai_base_url of [
    "",
    "https://api.openai.com@outside.example.invalid/v1",
    "https://outside.example.invalid/v1",
    "http://localhost:8000/v1",
    "https://api.openai.com/v1?",
    "https://api.openai.com/v1#",
    "https://api.openai.com/other",
  ])
    expect(await native({ ...apiKey, "config/read": { config: { ...config, openai_base_url } } })).toBeUndefined();
});

test("native routing requires a usable effective config, managed requirements response and auth status", async () => {
  for (const method of ["config/read", "configRequirements/read", "getAuthStatus"] as const) {
    expect(await native({ ...oauth, [method]: undefined })).toBeUndefined();
    expect(await native({ ...oauth, [method]: {} })).toBeUndefined();
  }

  expect(
    await native({ ...oauth, "config/read": { config: { ...config, features: { respect_system_proxy: true } } } }),
  ).toBeUndefined();
  expect(
    await native({ ...oauth, "configRequirements/read": { requirements: { allowedLoginMethods: ["api"] } } }),
  ).toBeUndefined();
});

test("both inference modes decline unverified managed routing, network and hook policies", async () => {
  const inference = { provider: "canopy_fixture", baseUrl: new URL("http://127.0.0.1:8000/v1/") };

  for (const requirements of [
    { modelProvider: "another_provider" },
    { modelProviders: { canopy_fixture: { base_url: "https://different.example.invalid/v1" } } },
    { chatgptBaseUrl: "https://chatgpt.com/backend-api" },
    { enforceResidency: "us" },
    { network: {} },
    { application: { network: { enabled: true } } },
    { featureRequirements: { network_proxy: true } },
    { featureRequirements: { hooks: false } },
    { allowManagedHooksOnly: true },
    { hooks: {} },
    { allowManagedHooksOnly: "false" },
  ]) {
    const responses = { ...oauth, "configRequirements/read": { requirements } };

    expect(await native(responses)).toBeUndefined();
    expect(await resolveProxyProtectedRoute(fixture(responses), inference)).toBeUndefined();
  }

  expect(await resolveProxyProtectedRoute(fixture({}), inference)).toBeUndefined();
  expect(await resolveProxyProtectedRoute(fixture({ "configRequirements/read": {} }), inference)).toBeUndefined();
  expect(
    await resolveProxyProtectedRoute(
      fixture({ "configRequirements/read": { requirements: { modelProvider: inference.provider } } }),
      inference,
    ),
  ).toEqual({ mode: "cliproxyapi", upstream: inference.baseUrl });
});
