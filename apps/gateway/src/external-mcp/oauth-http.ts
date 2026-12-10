import type { JsonObject } from "@canopy/domain/json";

export const MCP_CONTROL_SCOPE = "canopy:control";
export const MCP_AUTHORIZE_PATH = "/mcp/oauth/authorize";

const MAX_BODY_BYTES = 16 * 1024;

const responseHeaders = {
  "Cache-Control": "no-store",
  Pragma: "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

export function oauthJson(body: JsonObject, status = 200) {
  return Response.json(body, { status, headers: responseHeaders });
}

export function oauthError(error: string, status = 400) {
  return oauthJson({ error }, status);
}

export function oauthRedirect(redirectUri: string, fields: Record<string, string>, state: string | null) {
  const query = new URLSearchParams(fields);

  if (state !== null) query.set("state", state);
  const queryStart = redirectUri.indexOf("?");
  const separator = queryStart === -1 ? "?" : queryStart === redirectUri.length - 1 ? "" : "&";

  return new Response(null, {
    status: 303,
    headers: { ...responseHeaders, Location: `${redirectUri}${separator}${query}` },
  });
}

export function methodNotAllowed(allow: string) {
  return new Response(null, { status: 405, headers: { ...responseHeaders, Allow: allow } });
}

export function emptyOAuthResponse() {
  return new Response(null, { status: 200, headers: responseHeaders });
}

export function boundedOpaqueValue(value: string | null): value is string {
  return value !== null && /^[A-Za-z0-9._~-]{1,256}$/.test(value);
}

export function hasDuplicateFields(params: URLSearchParams) {
  const names = new Set<string>();

  for (const name of params.keys()) {
    if (name === "resource") continue;

    if (names.has(name)) return true;
    names.add(name);
  }

  return false;
}

export function targetsResource(params: URLSearchParams, canonicalResource: string) {
  const values = params.getAll("resource");

  return !values.length || (values.length === 1 && values[0] === canonicalResource);
}

async function readBody(request: Request, mediaType: string): Promise<string | Response> {
  const type = request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();

  if (type !== mediaType || !request.body) return oauthError("invalid_request");

  if (Number(request.headers.get("Content-Length")) > MAX_BODY_BYTES) return oauthError("invalid_request", 413);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();

      if (done) break;
      bytes += value.byteLength;

      if (bytes > MAX_BODY_BYTES) return oauthError("invalid_request", 413);
      chunks.push(value);
    }

    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, bytes));
  } catch {
    return oauthError("invalid_request");
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function readForm(request: Request): Promise<URLSearchParams | Response> {
  const body = await readBody(request, "application/x-www-form-urlencoded");

  if (body instanceof Response) return body;
  const params = new URLSearchParams(body);

  return hasDuplicateFields(params) ? oauthError("invalid_request") : params;
}

export function readRegistration(request: Request) {
  return readBody(request, "application/json");
}
