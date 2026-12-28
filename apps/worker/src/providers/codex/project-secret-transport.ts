import { zstdDecompressSync } from "node:zlib";
import { Option, Schema } from "effect";
import type { JsonObject, JsonValue } from "@canopy/domain";
import type { CodexAppServerLaunch } from "./launch.ts";
import { projectSecretHookClient } from "./project-secret-hooks.ts";
import { decodeJson, isJsonObject, isString } from "../json.ts";

function egressProxyConfigured(env: CodexAppServerLaunch["env"]) {
  return Object.entries(env).some(([name, value]) => /^(?:http|https|all)_proxy$/i.test(name) && Boolean(value));
}

export function secretRelayTransport(launch: CodexAppServerLaunch) {
  const inference = launch.httpInference;
  const nativeInference = launch.nativeInference;

  const client = launch.command.some((argument) => /^hooks[.=]/.test(argument))
    ? undefined
    : projectSecretHookClient(launch);

  if ((!inference && !nativeInference) || egressProxyConfigured(launch.env) || egressProxyConfigured(process.env))
    return undefined;

  return { inference, nativeInference, client };
}

// The base URL belongs to a single configured inference provider. Never relay an
// arbitrary path, follow an upstream redirect, or send an unparsed model body.
const inferencePaths = new Set(["responses", "responses/compact", "memories/trace_summarize"]);

export const responsesBody = Schema.is(
  Schema.Struct({
    model: Schema.NonEmptyString,
    input: Schema.Array(Schema.Struct({ type: Schema.NonEmptyString })),
  }),
);

const turnMetadata = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ turn_id: Schema.NonEmptyString })),
);

// The provider request may reach the relay before the app-server publishes turn/started.
// Only the same turn observed on both channels can unlock a file lease.
export function filteredTurn() {
  let active: string | undefined;
  let routed: string | undefined;

  return {
    begin(turn: string) {
      active = turn;

      return active === routed;
    },
    observe(headers: Headers) {
      routed = Option.getOrUndefined(turnMetadata(headers.get("x-codex-turn-metadata")))?.turn_id;

      return routed !== undefined && active === routed;
    },
  };
}

const MAX_COMPRESSED_BODY_BYTES = 16 * 1024 * 1024;
const MAX_JSON_BODY_BYTES = 64 * 1024 * 1024;
const CLIENT_VERSION_VALUE = /^[0-9A-Za-z._-]{1,64}$/u;

const hopHeaders = [
  "connection",
  "content-encoding",
  "content-length",
  "host",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];

const modelsRequestHeaders = [
  "accept",
  "authorization",
  "chatgpt-account-id",
  "openai-organization",
  "openai-project",
  "originator",
  "user-agent",
  "version",
  "x-client-request-id",
  "x-openai-account-routing-override",
];

export function codexModelPath(path: string): boolean {
  return inferencePaths.has(path);
}

/** Verified Codex versions use HTTP/SSE when the private relay rejects a WebSocket handshake with 426. */
export function codexResponsesHttpFallback(request: Request, path: string): Response | undefined {
  if (path === "responses" && request.method === "GET" && request.headers.get("upgrade")?.toLowerCase() === "websocket")
    return new Response(null, { status: 426 });

  return undefined;
}

export function redactCodexJson(value: JsonValue, redact: (text: string) => string): JsonValue {
  if (isString(value)) return redact(value);

  if (Array.isArray(value)) return value.map((item) => redactCodexJson(item, redact));

  if (isJsonObject(value))
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [redact(key), redactCodexJson(item, redact)]));

  return value;
}

function relayHeaders(source: Headers) {
  const headers = new Headers(source);

  for (const name of source.get("connection")?.split(",") ?? []) headers.delete(name.trim());

  for (const name of hopHeaders) headers.delete(name);

  return headers;
}

async function readBoundedBytes(request: Request, maxBytes: number): Promise<Uint8Array | "too_large"> {
  const declared = request.headers.get("content-length");

  if (declared !== null) {
    const length = Number(declared);

    if (Number.isFinite(length) && length > maxBytes) return "too_large";
  }

  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();

      if (done) break;

      if (!value) continue;
      total += value.byteLength;

      if (total > maxBytes) {
        await reader.cancel().catch(() => {});

        return "too_large";
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return combined;
}

function decodeRequestText(
  bytes: Uint8Array,
  encoding: string,
): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly status: 400 | 413 } {
  try {
    const raw = encoding === "zstd" ? zstdDecompressSync(bytes, { maxOutputLength: MAX_JSON_BODY_BYTES }) : bytes;

    if (raw.byteLength > MAX_JSON_BODY_BYTES) return { ok: false, status: 413 };

    return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(raw) };
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;

    return { ok: false, status: code === "ERR_BUFFER_TOO_LARGE" ? 413 : 400 };
  }
}

export async function redactModelRequest(
  request: Request,
  path: string,
  admit: (body: JsonObject) => Promise<JsonValue | undefined>,
  resolveUpstream: (headers: Headers) => URL | undefined,
  observe: () => TransformStream<Uint8Array, Uint8Array> | undefined,
): Promise<Response> {
  if (request.method !== "POST" || !codexModelPath(path)) return new Response(null, { status: 404 });

  const encoding = request.headers.get("content-encoding")?.trim().toLowerCase() ?? "";

  if (request.headers.get("upgrade") || (encoding !== "" && encoding !== "identity" && encoding !== "zstd"))
    return new Response(null, { status: 415 });

  try {
    const bytes = await readBoundedBytes(
      request,
      encoding === "zstd" ? MAX_COMPRESSED_BODY_BYTES : MAX_JSON_BODY_BYTES,
    );

    if (bytes === "too_large") return new Response(null, { status: 413 });
    const decoded = decodeRequestText(bytes, encoding);

    if (!decoded.ok) return new Response(null, { status: decoded.status });
    let parsed: unknown;

    try {
      parsed = JSON.parse(decoded.text);
    } catch {
      return new Response(null, { status: 400 });
    }

    const incoming = decodeJson(parsed);

    if (!isJsonObject(incoming)) return new Response(null, { status: 400 });

    const headers = relayHeaders(request.headers);
    const safe = await admit(incoming);

    if (!safe) return new Response(null, { status: 409 });
    const upstream = resolveUpstream(headers);

    if (!upstream) return new Response(null, { status: 409 });
    const body = JSON.stringify(safe);
    headers.set("accept-encoding", "identity");
    const url = new URL(path, upstream);
    url.search = new URL(request.url).search;

    const response = await fetch(url, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
      signal: request.signal,
    });

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();

      return new Response(null, { status: 502 });
    }

    const tracker = response.ok && path === "responses" && observe();

    return new Response(tracker && response.body ? response.body.pipeThrough(tracker) : response.body, {
      status: response.status,
      headers: relayHeaders(response.headers),
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}

/**
 * Native Codex cannot override `model_providers.openai.model_catalog_url` in thread config, so a protected
 * native thread requests `GET <relay>/models?client_version=...`. Only that read-only lookup is forwarded.
 */
export async function proxyNativeModelsRequest(
  request: Request,
  resolveUpstream: (headers: Headers) => URL | undefined,
): Promise<Response> {
  if (request.method !== "GET" || request.headers.get("upgrade") || request.headers.get("transfer-encoding"))
    return new Response(null, { status: 404 });
  const contentLength = request.headers.get("content-length");

  if (contentLength !== null && contentLength.trim() !== "0") return new Response(null, { status: 404 });

  const incomingUrl = new URL(request.url);
  const params = [...incomingUrl.searchParams.entries()];
  let clientVersion: string | undefined;

  if (params.length > 1) return new Response(null, { status: 404 });

  if (params.length === 1) {
    const [key, value] = params[0]!;

    if (key !== "client_version" || !CLIENT_VERSION_VALUE.test(value)) return new Response(null, { status: 404 });
    clientVersion = value;
  }

  const incoming = relayHeaders(request.headers);
  const headers = new Headers();

  for (const name of modelsRequestHeaders) {
    const value = incoming.get(name);

    if (value !== null) headers.set(name, value);
  }

  const upstream = resolveUpstream(headers);

  if (!upstream) return new Response(null, { status: 409 });

  headers.set("accept-encoding", "identity");
  const url = new URL("models", upstream);

  if (clientVersion) url.searchParams.set("client_version", clientVersion);

  try {
    const response = await fetch(url, {
      method: "GET",
      headers,
      redirect: "manual",
      signal: request.signal,
    });

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();

      return new Response(null, { status: 502 });
    }

    return new Response(response.body, {
      status: response.status,
      headers: relayHeaders(response.headers),
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}
