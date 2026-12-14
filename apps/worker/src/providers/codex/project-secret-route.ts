import { Effect, Option, Schema } from "effect";
import type { CodexAppServer } from "./app-server.ts";

export interface ProtectedRoute {
  readonly mode: "native" | "cliproxyapi";
  readonly upstream: URL;
  readonly authMethod?: "apikey" | "chatgpt";
  readonly chatgptAccountId?: string;
  readonly apiKeyDefault?: true;
}

type CodexRouteRpc = Pick<CodexAppServer["Service"], "request">;

const commercialApi = "https://api.openai.com/v1/";
const governmentApi = "https://gov.api.openai.com/v1/";
const defaultChatgpt = "https://chatgpt.com/backend-api/";

export function verifiedSecretVersion(userAgent: string) {
  return /^[^\s/]+\/(0\.164\.0|0\.172\.0|0\.174\.0|0\.177\.4)(?:\s|$)/u.exec(userAgent)?.[1];
}

const optionalText = Schema.optionalKey(Schema.NullOr(Schema.String));
const optionalBool = Schema.optionalKey(Schema.NullOr(Schema.Boolean));
const optionalJson = Schema.optionalKey(Schema.Json);

const networkFeatures = {
  network_proxy: optionalJson,
  respect_system_proxy: optionalBool,
};

const nativeConfigResponse = Schema.Struct({
  config: Schema.Struct({
    model_provider: Schema.Literal("openai"),
    openai_base_url: optionalText,
    chatgpt_base_url: optionalText,
    forced_chatgpt_workspace_id: optionalJson,
    features: Schema.optionalKey(Schema.NullOr(Schema.Struct(networkFeatures))),
    model_providers: Schema.optionalKey(
      Schema.NullOr(Schema.Struct({ openai: Schema.optionalKey(Schema.Struct({ model_catalog_url: optionalText })) })),
    ),
  }),
});

const loginMethod = Schema.Literals(["api", "chatgpt"]);

const requirementsResponse = Schema.Struct({
  requirements: Schema.NullOr(
    Schema.Struct({
      modelProvider: optionalText,
      modelProviders: optionalJson,
      allowedLoginMethods: Schema.optionalKey(Schema.NullOr(Schema.Array(loginMethod))),
      chatgptBaseUrl: optionalText,
      enforceResidency: optionalJson,
      network: optionalJson,
      application: Schema.optionalKey(Schema.NullOr(Schema.Struct({ network: optionalJson }))),
      featureRequirements: Schema.optionalKey(
        Schema.NullOr(Schema.Struct({ ...networkFeatures, hooks: optionalBool })),
      ),
      allowManagedHooksOnly: optionalBool,
      hooks: optionalJson,
    }),
  ),
});

const authStatusResponse = Schema.Struct({
  requiresOpenaiAuth: Schema.Literal(true),
  authMethod: Schema.Literals(["apikey", "chatgpt"]),
});

const accountReadResponse = Schema.Struct({
  requiresOpenaiAuth: Schema.Literal(true),
  account: Schema.Struct({ type: Schema.Literals(["apiKey", "chatgpt"]) }),
  workspaceRouting: Schema.NullOr(
    Schema.Struct({
      chatgptAccountId: Schema.String.check(Schema.makeFilter((id) => /^[\w-]+$/u.test(id))),
      backendOrigin: Schema.String,
      accountRoutingOverride: Schema.Literal("NO_CONSTRAINT"),
    }),
  ),
});

function networkMayBeRestricted(features?: (typeof nativeConfigResponse.Type)["config"]["features"]) {
  return (
    features?.respect_system_proxy === true || (features?.network_proxy != null && features.network_proxy !== false)
  );
}

function admitsRequirements(response: typeof requirementsResponse.Type, provider: string) {
  const { requirements } = response;

  return (
    (requirements?.modelProvider == null || requirements.modelProvider === provider) &&
    requirements?.modelProviders == null &&
    requirements?.chatgptBaseUrl == null &&
    requirements?.enforceResidency == null &&
    requirements?.network == null &&
    requirements?.application?.network == null &&
    !networkMayBeRestricted(requirements?.featureRequirements) &&
    requirements?.featureRequirements?.hooks !== false &&
    requirements?.allowManagedHooksOnly !== true &&
    requirements?.hooks == null
  );
}

function endpoint(value: string) {
  if (!/^https?:\/\//iu.test(value) || /[\s\\?#]/u.test(value) || !URL.canParse(value)) return undefined;
  const url = new URL(value);

  if (url.username || url.password) return undefined;

  return url.pathname.endsWith("/") ? url : new URL(`${url.href}/`);
}

function loopback(url: URL) {
  return url.hostname === "127.0.0.1" || url.hostname === "[::1]";
}

function chatgptOrigin(url: URL) {
  return (
    url.protocol === "https:" &&
    url.port === "" &&
    (url.hostname === "chat.openai.com" || url.hostname === "chatgpt.com" || url.hostname.endsWith(".chatgpt.com"))
  );
}

function apiKeyRoute(explicit: URL | undefined, version: string): ProtectedRoute | undefined {
  if (
    explicit &&
    explicit.href !== commercialApi &&
    explicit.href !== governmentApi &&
    !(loopback(explicit) && explicit.pathname === "/v1/")
  )
    return undefined;

  // Since 0.172, Codex chooses the default API origin from the key's FedRAMP prefix.
  // The token-free RPCs report the same auth and account type for both kinds of key.
  return {
    mode: "native",
    authMethod: "apikey",
    upstream: explicit ?? new URL(commercialApi),
    ...(!explicit && version !== "0.164.0" && { apiKeyDefault: true }),
  };
}

function chatgptUpstream(backend: URL, bootstrap: URL, explicit: URL | undefined) {
  if (backend.protocol !== "https:" || backend.pathname !== "/" || bootstrap.pathname !== "/backend-api/")
    return undefined;

  if (explicit && loopback(explicit)) {
    // The verified builds require HTTPS in account metadata even when an explicit
    // loopback /v1 provider bypasses workspace routing. Discovery still has to
    // attest the same numeric host and port through the configured loopback server.
    const port = explicit.port || (explicit.protocol === "https:" ? "443" : "80");
    const discoveryOrigin = new URL(`https://${explicit.hostname}:${port}`).origin;

    return explicit.pathname === "/v1/" && explicit.origin === bootstrap.origin && backend.origin === discoveryOrigin
      ? explicit
      : undefined;
  }

  if (!chatgptOrigin(bootstrap) || !chatgptOrigin(backend)) return undefined;

  if (bootstrap.href !== defaultChatgpt && bootstrap.origin !== backend.origin) return undefined;
  const discovered = new URL("/backend-api/codex/", backend);

  return explicit === undefined || explicit.href === discovered.href ? discovered : undefined;
}

export async function resolveNativeRouteFromAppServer(
  codex: CodexRouteRpc,
  cwd: string,
  userAgent: string,
): Promise<ProtectedRoute | undefined> {
  const version = verifiedSecretVersion(userAgent);

  if (!version) return undefined;

  try {
    return await Effect.runPromise(
      Effect.gen(function* () {
        const effective = Option.getOrUndefined(
          Schema.decodeUnknownOption(nativeConfigResponse)(yield* codex.request("config/read", { cwd })),
        );

        if (
          !effective ||
          networkMayBeRestricted(effective.config.features) ||
          effective.config.forced_chatgpt_workspace_id != null ||
          effective.config.model_providers?.openai?.model_catalog_url != null
        )
          return undefined;

        const requirements = Option.getOrUndefined(
          Schema.decodeUnknownOption(requirementsResponse)(yield* codex.request("configRequirements/read", null)),
        );

        if (!requirements || !admitsRequirements(requirements, "openai")) return undefined;

        const status = Option.getOrUndefined(
          Schema.decodeUnknownOption(authStatusResponse)(
            yield* codex.request("getAuthStatus", { includeToken: false, refreshToken: false }),
          ),
        );

        if (!status) return undefined;
        const allowed = requirements.requirements?.allowedLoginMethods;

        if (allowed && !allowed.includes(status.authMethod === "apikey" ? "api" : "chatgpt")) return undefined;

        const account = Option.getOrUndefined(
          Schema.decodeUnknownOption(accountReadResponse)(
            yield* codex.request("account/read", { refreshToken: false }),
          ),
        );

        if (!account) return undefined;

        const explicit =
          effective.config.openai_base_url == null ? undefined : endpoint(effective.config.openai_base_url);

        if (effective.config.openai_base_url != null && !explicit) return undefined;

        if (status.authMethod === "apikey") {
          if (account.account.type !== "apiKey" || account.workspaceRouting !== null) return undefined;

          return apiKeyRoute(explicit, version);
        }

        // All verified versions, including 0.164.0, report workspaceRouting.
        // Bootstrap config alone cannot establish the OAuth destination or account ID.
        if (account.account.type !== "chatgpt" || !account.workspaceRouting) return undefined;
        const { backendOrigin, chatgptAccountId } = account.workspaceRouting;
        const bootstrap = endpoint(effective.config.chatgpt_base_url ?? defaultChatgpt);
        const backend = endpoint(backendOrigin);
        const upstream = bootstrap && backend && chatgptUpstream(backend, bootstrap, explicit);

        return (
          upstream && ({ mode: "native", upstream, authMethod: "chatgpt", chatgptAccountId } satisfies ProtectedRoute)
        );
      }).pipe(Effect.timeout("10 seconds")),
    );
  } catch {
    return undefined;
  }
}

export async function resolveProxyProtectedRoute(
  codex: CodexRouteRpc,
  inference: { readonly provider: string; readonly baseUrl: URL },
): Promise<ProtectedRoute | undefined> {
  const upstream = endpoint(inference.baseUrl.href);

  if (!upstream) return undefined;

  try {
    const result = await Effect.runPromise(
      codex.request("configRequirements/read", null).pipe(Effect.timeout("5 seconds")),
    );

    const requirements = Option.getOrUndefined(Schema.decodeUnknownOption(requirementsResponse)(result));

    return requirements && admitsRequirements(requirements, inference.provider)
      ? { mode: "cliproxyapi", upstream }
      : undefined;
  } catch {
    return undefined;
  }
}
