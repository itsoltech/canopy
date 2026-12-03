import { createHash } from "node:crypto";
import { OAuthClientMetadataSchema } from "@modelcontextprotocol/sdk/shared/auth.js";
import { isLoopback } from "@canopy/transport/web-ingress";
import {
  MCP_CONTROL_SCOPE,
  boundedOpaqueValue,
  emptyOAuthResponse,
  oauthError,
  oauthJson,
  readForm,
  readRegistration,
  targetsResource,
} from "./oauth-http.ts";
import type { OAuthContext } from "./oauth.ts";

export const MCP_GRANT_TYPES = ["authorization_code", "refresh_token"] as const;
const callbackFields = ["code", "state", "error", "error_description", "error_uri", "iss"];

function validRedirect(raw: string) {
  if (raw.length > 2048 || /[^!-~]|[#\\]/.test(raw)) return false;

  if (!/^https?:\/\/[^/?@]+(?:[/?]|$)/.test(raw)) return false;
  const uri = URL.parse(raw);

  if (!uri || uri.username || uri.password) return false;

  if (!(uri.protocol === "https:" || (uri.protocol === "http:" && isLoopback(uri.hostname)))) return false;

  return !callbackFields.some((field) => uri.searchParams.has(field));
}

export async function registerClient({ store, owner }: OAuthContext, request: Request) {
  const body = await readRegistration(request);

  if (body instanceof Response) return body;
  let parsed: ReturnType<typeof OAuthClientMetadataSchema.safeParse>;

  try {
    parsed = OAuthClientMetadataSchema.safeParse(JSON.parse(body));
  } catch {
    return oauthError("invalid_client_metadata");
  }

  if (!parsed.success)
    return oauthError(
      parsed.error.issues.some((issue) => issue.path[0] === "redirect_uris")
        ? "invalid_redirect_uri"
        : "invalid_client_metadata",
    );

  const {
    redirect_uris: redirectUris,
    token_endpoint_auth_method: authMethod,
    grant_types: grantTypes = ["authorization_code"],
    response_types: responseTypes = ["code"],
    client_name: clientName,
    scope,
  } = parsed.data;

  if (
    redirectUris.length < 1 ||
    redirectUris.length > 5 ||
    new Set(redirectUris).size !== redirectUris.length ||
    !redirectUris.every(validRedirect)
  )
    return oauthError("invalid_redirect_uri");

  if (
    authMethod !== "none" ||
    !grantTypes.includes("authorization_code") ||
    grantTypes.some((type) => type !== "authorization_code" && type !== "refresh_token") ||
    responseTypes.length !== 1 ||
    responseTypes[0] !== "code" ||
    (scope !== undefined && scope !== MCP_CONTROL_SCOPE) ||
    (clientName !== undefined &&
      (!clientName.trim() || clientName.length > 120 || /[\p{Cc}\p{Bidi_Control}]/u.test(clientName)))
  )
    return oauthError("invalid_client_metadata");

  const client = await store.registerClient({
    ...owner,
    redirectUris,
    ...(clientName !== undefined && { clientName }),
    now: Date.now(),
  });

  if (!client) return oauthError("temporarily_unavailable", 503);

  return oauthJson(
    {
      client_id: client.clientId,
      client_id_issued_at: Math.floor(client.createdAt / 1000),
      redirect_uris: client.redirectUris,
      ...(client.clientName !== null && { client_name: client.clientName }),
      token_endpoint_auth_method: "none",
      grant_types: MCP_GRANT_TYPES,
      response_types: ["code"],
      scope: MCP_CONTROL_SCOPE,
    },
    201,
  );
}

async function publicClientForm({ store, owner }: OAuthContext, request: Request) {
  const params = await readForm(request);

  if (params instanceof Response) return params;
  const clientId = params.get("client_id");

  if (request.headers.has("Authorization") || params.has("client_secret") || !boundedOpaqueValue(clientId))
    return oauthError("invalid_client");
  const client = await store.getClient({ ...owner, clientId });

  if (!client) return oauthError("invalid_client");

  return { params, clientId };
}

export async function exchangeToken(context: OAuthContext, request: Request) {
  const form = await publicClientForm(context, request);

  if (form instanceof Response) return form;
  const { params, clientId } = form;
  const { store, owner, resource } = context;
  const scope = params.get("scope");

  if (!targetsResource(params, resource)) return oauthError("invalid_target");

  if (scope !== null && scope !== MCP_CONTROL_SCOPE) return oauthError("invalid_scope");
  const grantType = params.get("grant_type");
  const grant = { ...owner, clientId, resource, now: Date.now() };
  let tokens;

  if (grantType === "authorization_code") {
    const code = params.get("code");
    const redirectUri = params.get("redirect_uri");
    const verifier = params.get("code_verifier");

    if (!boundedOpaqueValue(code) || !redirectUri || !verifier || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier))
      return oauthError("invalid_request");
    const codeChallenge = createHash("sha256").update(verifier).digest("base64url");

    tokens = await store.exchangeCode({ ...grant, code, redirectUri, codeChallenge });
  } else if (grantType === "refresh_token") {
    const refreshToken = params.get("refresh_token");

    if (!boundedOpaqueValue(refreshToken)) return oauthError("invalid_request");
    tokens = await store.refreshTokens({ ...grant, refreshToken });
  } else {
    return oauthError(grantType ? "unsupported_grant_type" : "invalid_request");
  }

  if (!tokens) return oauthError("invalid_grant");

  return oauthJson({
    token_type: "Bearer",
    access_token: tokens.accessToken,
    refresh_token: tokens.refreshToken,
    expires_in: tokens.expiresIn,
    scope: tokens.scope,
  });
}

export async function revokeToken(context: OAuthContext, request: Request) {
  const form = await publicClientForm(context, request);

  if (form instanceof Response) return form;
  const { params, clientId } = form;
  const token = params.get("token");

  if (!token) return oauthError("invalid_request");

  if (!targetsResource(params, context.resource)) return oauthError("invalid_target");

  if (boundedOpaqueValue(token))
    await context.store.revokeToken({ ...context.owner, clientId, token, now: Date.now() });

  return emptyOAuthResponse();
}
