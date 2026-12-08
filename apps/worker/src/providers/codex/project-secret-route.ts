import type { JsonValue } from "@canopy/domain";
import { Effect, Option, Schema } from "effect";
import type { CodexAppServer, CodexMethods } from "./app-server.ts";
import type { CodexAppServerLaunch } from "./launch.ts";

const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1/";
const DEFAULT_CHATGPT_BASE_URL = "https://chatgpt.com/backend-api/";

const optionalText = Schema.optionalKey(Schema.NullOr(Schema.String));
const optionalBool = Schema.optionalKey(Schema.NullOr(Schema.Boolean));
const optionalJson = Schema.optionalKey(Schema.Json);

const NativeConfigResponse = Schema.Struct({
  config: Schema.Struct({
    model_provider: Schema.Literal("openai"),
    openai_base_url: optionalText,
    chatgpt_base_url: optionalText,
  }),
  origins: Schema.optionalKey(Schema.Struct({ chatgpt_base_url: optionalJson })),
});

const RequirementsResponse = Schema.Struct({
  requirements: Schema.NullOr(
    Schema.Struct({
      modelProvider: optionalText,
      modelProviders: optionalJson,
      chatgptBaseUrl: optionalText,
      enforceResidency: optionalJson,
      network: optionalJson,
      application: Schema.optionalKey(Schema.NullOr(Schema.Struct({ network: optionalJson }))),
      allowManagedHooksOnly: optionalBool,
    }),
  ),
});

const AuthStatusResponse = Schema.Struct({
  requiresOpenaiAuth: Schema.Literal(true),
  authMethod: Schema.NullOr(Schema.Literals(["apikey", "chatgpt"])),
});

const AccountReadResponse = Schema.Struct({
  account: Schema.NullOr(
    Schema.Struct({
      type: Schema.String,
    }),
  ),
  workspaceRouting: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        chatgptAccountId: Schema.String,
        backendOrigin: Schema.String,
        accountRoutingOverride: Schema.String,
      }),
    ),
  ),
});

export interface ProtectedRoute {
  readonly mode: "cliproxyapi" | "native";
  readonly upstream: URL;
  readonly authMethod?: "apikey" | "chatgpt";
  readonly chatgptAccountId?: string;
}

export function envValue(env: CodexAppServerLaunch["env"], name: string): string | undefined {
  if (process.platform !== "win32") return env[name];
  const lower = name.toLowerCase();

  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === lower) return value;
  }

  return undefined;
}

function withTrailingSlash(url: URL): URL {
  return url.pathname.endsWith("/") ? url : new URL(`${url.href}/`);
}

function parseEndpointUrl(value: string): URL | undefined {
  if (value.trim() !== value) return undefined;

  try {
    const url = new URL(value);
    const loopback = url.hostname === "127.0.0.1" || url.hostname === "[::1]";

    if (
      (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
      url.username ||
      url.password ||
      url.href.includes("?") ||
      url.href.includes("#")
    )
      return undefined;

    return url;
  } catch {
    return undefined;
  }
}

function parseOriginUrl(value: string): URL | undefined {
  const url = parseEndpointUrl(value);

  if (!url || (url.pathname !== "/" && url.pathname !== "")) return undefined;

  return url;
}

export function resolveNativeProtectedRoute(
  configResult: CodexMethods["config/read"]["result"] | JsonValue,
  requirementsResult: CodexMethods["configRequirements/read"]["result"] | JsonValue,
  authStatusResult: CodexMethods["getAuthStatus"]["result"] | JsonValue,
  accountResult: CodexMethods["account/read"]["result"] | JsonValue | undefined,
  launchEnv: CodexAppServerLaunch["env"],
): ProtectedRoute | undefined {
  const decodedConfig = Option.getOrUndefined(Schema.decodeUnknownOption(NativeConfigResponse)(configResult));
  const decodedReqs = Option.getOrUndefined(Schema.decodeUnknownOption(RequirementsResponse)(requirementsResult));
  const decodedAuth = Option.getOrUndefined(Schema.decodeUnknownOption(AuthStatusResponse)(authStatusResult));

  if (!decodedConfig || !decodedReqs || !decodedAuth || !decodedAuth.authMethod) return undefined;
  const req = decodedReqs.requirements;

  if (
    (req?.modelProvider != null && req.modelProvider !== "openai") ||
    req?.modelProviders != null ||
    req?.chatgptBaseUrl != null ||
    req?.enforceResidency != null ||
    req?.network != null ||
    req?.application?.network != null ||
    req?.allowManagedHooksOnly === true
  )
    return undefined;

  const { config, origins } = decodedConfig;
  const authMethod = decodedAuth.authMethod;

  const decodedAccount =
    accountResult !== undefined
      ? Option.getOrUndefined(Schema.decodeUnknownOption(AccountReadResponse)(accountResult))
      : undefined;

  // Explicit openai_base_url routes both API key and ChatGPT OAuth directly without workspace routing.
  if (config.openai_base_url != null) {
    const explicit = parseEndpointUrl(config.openai_base_url);

    if (!explicit) return undefined;

    const chatgptAccountId =
      authMethod === "chatgpt" ? (decodedAccount?.workspaceRouting?.chatgptAccountId ?? undefined) : undefined;

    return {
      mode: "native",
      authMethod,
      upstream: withTrailingSlash(explicit),
      ...(chatgptAccountId && { chatgptAccountId }),
    };
  }

  if (authMethod === "apikey") {
    const envBase = envValue(launchEnv, "OPENAI_BASE_URL");
    const target = parseEndpointUrl(envBase || DEFAULT_OPENAI_BASE_URL);

    if (!target) return undefined;

    return { mode: "native", authMethod: "apikey", upstream: withTrailingSlash(target) };
  }

  // ChatGPT OAuth without openai_base_url must verify the active account and workspace routing.
  if (!decodedAccount || decodedAccount.account?.type !== "chatgpt") return undefined;
  const chatgptBase = parseEndpointUrl(config.chatgpt_base_url ?? DEFAULT_CHATGPT_BASE_URL);

  if (!chatgptBase) return undefined;

  const routing = decodedAccount.workspaceRouting;

  if (routing != null) {
    const origin = parseOriginUrl(routing.backendOrigin);

    if (!origin || !routing.chatgptAccountId) return undefined;

    const explicitChatgpt =
      config.chatgpt_base_url != null &&
      (config.chatgpt_base_url !== DEFAULT_CHATGPT_BASE_URL || origins?.chatgpt_base_url != null);

    if (explicitChatgpt && chatgptBase.origin !== origin.origin) return undefined;

    return {
      mode: "native",
      authMethod: "chatgpt",
      upstream: new URL("/backend-api/codex/", origin),
      chatgptAccountId: routing.chatgptAccountId,
    };
  }

  // Older verified builds without workspaceRouting use <chatgpt_base_url>/codex/ when path ends with /backend-api.
  if (!/\/backend-api\/?$/u.test(chatgptBase.pathname)) return undefined;

  return {
    mode: "native",
    authMethod: "chatgpt",
    upstream: new URL("codex/", withTrailingSlash(chatgptBase)),
  };
}

export type CodexRouteRpc = Pick<CodexAppServer["Service"], "request">;

export async function resolveProxyProtectedRoute(
  codex: CodexRouteRpc,
  inference: { readonly provider: string; readonly baseUrl: URL },
): Promise<ProtectedRoute | undefined> {
  const reqs = await Effect.runPromise(
    codex.request("configRequirements/read", null).pipe(
      Effect.timeout("5 seconds"),
      Effect.map((result) => Option.getOrUndefined(Schema.decodeUnknownOption(RequirementsResponse)(result))),
      Effect.orElseSucceed(() => undefined),
    ),
  );

  if (
    !reqs ||
    reqs.requirements?.allowManagedHooksOnly === true ||
    (reqs.requirements?.modelProvider != null && reqs.requirements.modelProvider !== inference.provider)
  )
    return undefined;

  return { mode: "cliproxyapi", upstream: inference.baseUrl };
}

export async function resolveNativeRouteFromAppServer(
  codex: CodexRouteRpc,
  cwd: string,
  launchEnv: CodexAppServerLaunch["env"],
): Promise<ProtectedRoute | undefined> {
  try {
    return await Effect.runPromise(
      Effect.gen(function* () {
        const config = yield* codex.request("config/read", { cwd });
        const requirements = yield* codex.request("configRequirements/read", null);
        const authStatus = yield* codex.request("getAuthStatus", { includeToken: false, refreshToken: false });
        const decodedConfig = Option.getOrUndefined(Schema.decodeUnknownOption(NativeConfigResponse)(config));
        const decodedAuth = Option.getOrUndefined(Schema.decodeUnknownOption(AuthStatusResponse)(authStatus));

        if (!decodedConfig || !decodedAuth?.authMethod) return undefined;
        let account: CodexMethods["account/read"]["result"] | undefined;

        if (decodedAuth.authMethod === "chatgpt") {
          const readAccount = codex.request("account/read", { refreshToken: false });

          account =
            decodedConfig.config.openai_base_url != null
              ? yield* readAccount.pipe(Effect.orElseSucceed(() => undefined))
              : yield* readAccount;
        }

        return resolveNativeProtectedRoute(config, requirements, authStatus, account, launchEnv);
      }).pipe(Effect.timeout("10 seconds")),
    );
  } catch {
    return undefined;
  }
}
