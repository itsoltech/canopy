import { isLoopback } from "@canopy/transport/web-ingress";
import { MCP_GRANT_TYPES, exchangeToken, registerClient, revokeToken } from "./oauth-client.ts";
import { beginAuthorization, continueAuthorization } from "./oauth-consent.ts";
import { MCP_AUTHORIZE_PATH, MCP_CONTROL_SCOPE, methodNotAllowed, oauthJson } from "./oauth-http.ts";
import type { ExternalMcpStore } from "./store.ts";

const protectedResourceMetadataPath = "/.well-known/oauth-protected-resource/mcp";
const authorizationMetadataPath = "/.well-known/oauth-authorization-server";
export const MCP_REGISTER_PATH = "/mcp/oauth/register";
export const MCP_TOKEN_PATH = "/mcp/oauth/token";
export const MCP_REVOKE_PATH = "/mcp/oauth/revoke";

export interface OAuthContext {
  readonly store: ExternalMcpStore;
  readonly owner: { readonly ownerId: string; readonly issuer: string };
  readonly resource: string;
}

export function mcpProtectedResourceMetadataUrl(origin: string) {
  return `${origin}${protectedResourceMetadataPath}`;
}

export function createOAuthRoutes(store: ExternalMcpStore, origin: string, ownerId: string) {
  const issuer = new URL(origin);

  if (
    issuer.origin !== origin ||
    !(issuer.protocol === "https:" || (issuer.protocol === "http:" && isLoopback(issuer.hostname)))
  )
    throw new Error("External MCP requires a canonical HTTPS origin or an HTTP loopback origin");
  const resource = `${origin}/mcp`;
  const context: OAuthContext = { store, owner: { ownerId, issuer: origin }, resource };

  const protectedResourceMetadata = {
    resource,
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    scopes_supported: [MCP_CONTROL_SCOPE],
  };

  const authorizationMetadata = {
    issuer: origin,
    authorization_endpoint: `${origin}${MCP_AUTHORIZE_PATH}`,
    registration_endpoint: `${origin}${MCP_REGISTER_PATH}`,
    token_endpoint: `${origin}${MCP_TOKEN_PATH}`,
    revocation_endpoint: `${origin}${MCP_REVOKE_PATH}`,
    code_challenge_methods_supported: ["S256"],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: MCP_GRANT_TYPES,
    scopes_supported: [MCP_CONTROL_SCOPE],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: false,
  };

  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const method = request.method;

    switch (url.pathname) {
      case protectedResourceMetadataPath:
      case "/.well-known/oauth-protected-resource":
        return method === "GET" ? oauthJson(protectedResourceMetadata) : methodNotAllowed("GET");
      case authorizationMetadataPath:
        return method === "GET" ? oauthJson(authorizationMetadata) : methodNotAllowed("GET");
      case MCP_REGISTER_PATH:
        return method === "POST" ? registerClient(context, request) : methodNotAllowed("POST");
      case MCP_AUTHORIZE_PATH:
        if (method === "GET") return beginAuthorization(context, url);

        if (method === "POST") return continueAuthorization(context, request);

        return methodNotAllowed("GET, POST");
      case MCP_TOKEN_PATH:
        return method === "POST" ? exchangeToken(context, request) : methodNotAllowed("POST");
      case MCP_REVOKE_PATH:
        return method === "POST" ? revokeToken(context, request) : methodNotAllowed("POST");
      default:
        return undefined;
    }
  };
}
