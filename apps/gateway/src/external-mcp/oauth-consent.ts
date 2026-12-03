import { createHash, randomBytes } from "node:crypto";
import {
  MCP_AUTHORIZE_PATH,
  MCP_CONTROL_SCOPE,
  boundedOpaqueValue,
  hasDuplicateFields,
  oauthError,
  oauthRedirect,
  readForm,
  targetsResource,
} from "./oauth-http.ts";
import type { OAuthContext } from "./oauth.ts";
import type { ExternalMcpAuthorization } from "./store.ts";

const style = `
  body { color-scheme: light dark; max-width: 42rem; margin: 3rem auto; padding: 0 1rem;
    font: 1rem/1.5 system-ui, sans-serif; overflow-wrap: anywhere; }
  dd { margin: 0 0 .75rem; }
`;

const styleHash = createHash("sha256").update(style).digest("base64");
const settings = "<strong>Settings → MCP server</strong>";

function authorizationPage(title: string, content: string, status = 200, cookie?: string) {
  const headers = new Headers({
    "Content-Type": "text/html; charset=utf-8",
    // Keep the POST Origin available without sending the authorization query as a referrer.
    "Referrer-Policy": "strict-origin",
    "Cache-Control": "no-store",
    // form-action 'self' can block the validated cross-origin OAuth redirect after the POST.
    "Content-Security-Policy": `default-src 'none'; script-src 'none'; style-src 'sha256-${styleHash}'; base-uri 'none'; frame-ancestors 'none'`,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  });

  if (cookie) headers.set("Set-Cookie", cookie);

  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Canopy</title><style>${style}</style><main><h1>${title}</h1>${content}</main></html>`,
    { status, headers },
  );
}

function continueForm(id: string) {
  return `<form method="post" action="${MCP_AUTHORIZE_PATH}">
  <input type="hidden" name="request_id" value="${Bun.escapeHTML(id)}"><button type="submit">Continue</button>
</form>`;
}

function approvalPage(authorization: ExternalMcpAuthorization, cookie: string) {
  const { authorizationId, clientId, clientName, redirectUri } = authorization;

  const name =
    clientName === null ? "" : `<dt>App name (supplied by the client)</dt><dd>${Bun.escapeHTML(clientName)}</dd>`;

  return authorizationPage(
    "Connect a client to Canopy",
    `<p>This client requests access to control Canopy across this gateway.</p>
<p>Open ${settings} in Canopy. Compare the details below before approving the request there.</p>
<dl>${name}
  <dt>Client ID</dt><dd><code>${Bun.escapeHTML(clientId)}</code></dd>
  <dt>Redirect host</dt><dd><code>${Bun.escapeHTML(new URL(redirectUri).host)}</code></dd>
  <dt>Redirect URL</dt><dd><code>${Bun.escapeHTML(redirectUri)}</code></dd>
  <dt>Scope</dt><dd><code>${MCP_CONTROL_SCOPE}</code></dd>
  <dt>Request ID</dt><dd><code>${Bun.escapeHTML(authorizationId)}</code></dd>
</dl>
<p>After approval, return to this page.</p>${continueForm(authorizationId)}`,
    200,
    cookie,
  );
}

function browserBinding(secret: string) {
  return createHash("sha256").update(secret).digest("base64url");
}

function bindingCookieName(issuer: string, id: string) {
  const prefix = issuer.startsWith("https:") ? "__Host-" : "";

  return `${prefix}canopy-mcp-approval-${id}`;
}

function bindingCookie(issuer: string, id: string, secret: string, maxAge: number) {
  const secure = issuer.startsWith("https:") ? "; Secure" : "";

  return `${bindingCookieName(issuer, id)}=${secret}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure}`;
}

function getBrowserSecret(request: Request, issuer: string, id: string) {
  const prefix = `${bindingCookieName(issuer, id)}=`;

  const match = request.headers
    .get("Cookie")
    ?.split(";")
    .find((cookie) => cookie.trimStart().startsWith(prefix));

  const secret = match?.trimStart().slice(prefix.length) ?? "";

  return /^[A-Za-z0-9_-]{43}$/.test(secret) ? secret : undefined;
}

function validatedAuthorization(
  params: URLSearchParams,
  canonicalResource: string,
): { challenge: string } | { error: string } {
  const responseMode = params.get("response_mode");
  const scope = params.get("scope");
  const challenge = params.get("code_challenge");

  if (!targetsResource(params, canonicalResource)) return { error: "invalid_target" };

  if (params.get("response_type") !== "code") return { error: "unsupported_response_type" };

  if (scope !== null && scope !== MCP_CONTROL_SCOPE) return { error: "invalid_scope" };

  if (responseMode !== null && responseMode !== "query") return { error: "invalid_request" };

  if (params.get("code_challenge_method") !== "S256" || !challenge || !/^[A-Za-z0-9_-]{43}$/.test(challenge))
    return { error: "invalid_request" };

  return { challenge };
}

export async function beginAuthorization(context: OAuthContext, url: URL) {
  if (url.search.length > 8192) return oauthError("invalid_request", 414);
  const { store, owner, resource } = context;
  const params = url.searchParams;
  const clientId = params.get("client_id");
  const redirectUri = params.get("redirect_uri");

  if (hasDuplicateFields(params) || !boundedOpaqueValue(clientId) || !redirectUri) return oauthError("invalid_request");
  const client = await store.getClient({ ...owner, clientId });

  if (!client?.redirectUris.includes(redirectUri)) return oauthError("invalid_request");
  const state = params.get("state");

  if (state !== null && (state.length > 1024 || /[^ -~]/.test(state))) return oauthError("invalid_request");
  const result = validatedAuthorization(params, resource);

  if ("error" in result) return oauthRedirect(redirectUri, { error: result.error }, state);
  const now = Date.now();
  const secret = randomBytes(32).toString("base64url");

  const authorization = await store.createAuthorization({
    ...owner,
    clientId,
    redirectUri,
    ...(state !== null && { state }),
    codeChallenge: result.challenge,
    browserBinding: browserBinding(secret),
    scope: MCP_CONTROL_SCOPE,
    resource,
    now,
  });

  if (!authorization) return oauthRedirect(redirectUri, { error: "temporarily_unavailable" }, state);
  const maxAge = Math.max(1, Math.ceil((authorization.expiresAt - now) / 1000));

  return approvalPage(authorization, bindingCookie(owner.issuer, authorization.authorizationId, secret, maxAge));
}

function expiredApproval() {
  return authorizationPage(
    "Could not continue",
    "<p>Restart the connection from the client to get a new request.</p>",
    400,
  );
}

export async function continueAuthorization(context: OAuthContext, request: Request) {
  const { store, owner } = context;

  if (request.headers.get("Origin") !== owner.issuer) return expiredApproval();
  const params = await readForm(request);

  if (params instanceof Response) return params;
  const authorizationId = params.get("request_id");

  if (params.size !== 1 || !boundedOpaqueValue(authorizationId)) return expiredApproval();
  const secret = getBrowserSecret(request, owner.issuer, authorizationId);

  if (!secret) return expiredApproval();

  const result = await store.continueAuthorization({
    ...owner,
    authorizationId,
    browserBinding: browserBinding(secret),
    now: Date.now(),
  });

  if (!result)
    return authorizationPage(
      "Could not continue",
      `<p>Check that request <code>${Bun.escapeHTML(authorizationId)}</code> is approved in ${settings}.</p>
<p>If the request has expired, restart the connection from the client.</p>${continueForm(authorizationId)}`,
      409,
    );
  const response = oauthRedirect(result.authorization.redirectUri, { code: result.code }, result.authorization.state);

  response.headers.set("Set-Cookie", bindingCookie(owner.issuer, authorizationId, "", 0));

  return response;
}
