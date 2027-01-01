import { Code, ConnectError } from "@connectrpc/connect";
import { Schema } from "effect";
import { redactConnector } from "../connectors/oauth.ts";
import { GitHubHttpFailure } from "./http-failure.ts";
import { jobLogHttp } from "./log-http.ts";
import { avatarUrl } from "./avatar-url.ts";
import { imageHttp } from "./image-http.ts";
import { setTimeout } from "node:timers/promises";

export { GitHubHttpFailure, githubFailure } from "./http-failure.ts";

export interface GitHubOptions {
  readonly clientId?: string;
  readonly slug?: string;
  /** In-process fixture injection only; endpoint origins are never configurable by clients. */
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Minimum spacing between GitHub mutations in ms (production default: 1_000). */
  readonly mutationPaceMs?: number;
}

export function githubConfig(options: GitHubOptions = {}) {
  const clientId = options.clientId ?? process.env["CANOPY_GITHUB_APP_CLIENT_ID"] ?? "Iv23liqSybfDzvusCyjP";
  const slug = options.slug ?? process.env["CANOPY_GITHUB_APP_SLUG"] ?? "canopy-by-it-sol";

  return { clientId, slug, configured: /^[A-Za-z0-9_.-]{1,100}$/.test(clientId) && /^[a-z0-9-]{1,100}$/.test(slug) };
}

/** Bound the decoded response before JSON parsing; never retain vendor error bodies. */
async function bodyText(response: Response) {
  const reader = response.body?.getReader();

  if (!reader) throw new GitHubHttpFailure(200, 0, undefined, "invalid_response");
  let size = 0;
  const parts: Uint8Array[] = [];

  try {
    for (;;) {
      const part = await reader.read();

      if (part.done) break;
      size += part.value.byteLength;

      if (size > 2 * 1024 * 1024) throw new GitHubHttpFailure(200, 0, undefined, "response_too_large");
      parts.push(part.value);
    }
  } finally {
    await reader.cancel();
  }

  return Buffer.concat(parts).toString("utf8");
}

/** Only these Actions endpoints document successful responses without a JSON body. */
function emptyActionsResponse(path: string, method: string | undefined, status: number) {
  if (method !== "POST") return false;
  const root = "^/repos/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/actions/";

  return (
    (status === 201 &&
      new RegExp(`${root}(runs/[1-9][0-9]*/(rerun|rerun-failed-jobs)|jobs/[1-9][0-9]*/rerun)$`).test(path)) ||
    (status === 202 && new RegExp(`${root}runs/[1-9][0-9]*/cancel$`).test(path))
  );
}

export class GitHubHttp {
  readonly config;
  readonly now;
  readonly wait;
  readonly mutationPaceMs: number;
  #fetch;
  #injectedFetch;
  constructor(options: GitHubOptions = {}) {
    this.config = githubConfig(options);
    this.#fetch = options.fetch ?? fetch;
    this.#injectedFetch = options.fetch;
    this.now = options.now ?? Date.now;
    this.wait = options.wait ?? ((ms: number, signal: AbortSignal) => setTimeout(ms, undefined, { signal }));
    this.mutationPaceMs = options.mutationPaceMs ?? 1_000;
  }
  async detailed(path: string, init: RequestInit, secrets: readonly string[] = []) {
    if (/^\/repos\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/actions\/jobs\/[1-9][0-9]*\/logs$/.test(path))
      return jobLogHttp(path, init, secrets, this.#fetch, this.#injectedFetch, this.now());
    const origin = path.startsWith("/login/") ? "https://github.com" : "https://api.github.com";

    const response = await this.#fetch(`${origin}${path}`, {
      ...init,
      redirect: "error",
      signal: AbortSignal.any([...(init.signal ? [init.signal] : []), AbortSignal.timeout(15_000)]),
      headers: { Accept: "application/json", "X-GitHub-Api-Version": "2022-11-28", ...init.headers },
    });

    const headers = new Headers(response.headers);

    if (secrets.length) for (const [name, value] of headers) headers.set(name, redactConnector(value, {}, secrets));

    if (response.status === 304) return { status: 304, headers, value: null };

    if (response.status === 204) return { status: 204, headers, value: {} };

    if (!response.ok) {
      // The HTTP status and retry headers suffice if the body cannot be read.
      const message = await bodyText(response).catch(() => "");
      const retryAfter = response.headers.get("retry-after") ?? "";
      const retry = Number(retryAfter) || Math.max(0, ((Date.parse(retryAfter) || 0) - this.now()) / 1000);
      const reset = Number(response.headers.get("x-ratelimit-reset")) * 1000;

      const limited =
        response.status === 429 ||
        (response.status === 403 &&
          (response.headers.get("x-ratelimit-remaining") === "0" || retry > 0 || /rate limit|abuse/i.test(message)));

      const ambiguous =
        response.status === 403 &&
        !limited &&
        !headers.has("x-github-sso") &&
        !/resource not accessible|permission|forbidden|insufficient scope/i.test(message);

      throw new GitHubHttpFailure(
        response.status,
        limited ? Math.max(this.now() + (retry || 60) * 1000, reset) : 0,
        headers,
        ambiguous ? "repository_not_found_or_inaccessible" : undefined,
      );
    }

    const text = response.body ? await bodyText(response) : "";

    if (!text.trim() && emptyActionsResponse(path, init.method, response.status))
      return { status: response.status, headers, value: {} };

    try {
      const decoded = Schema.decodeUnknownSync(Schema.Json)(
        JSON.parse(secrets.length ? redactConnector(text, {}, secrets) : text),
      );

      const value = Schema.decodeUnknownSync(Schema.JsonObject)(Array.isArray(decoded) ? { items: decoded } : decoded);

      return { status: response.status, headers, value };
    } catch {
      throw new GitHubHttpFailure(response.status, 0, headers, "invalid_response");
    }
  }
  async image(value: string, etag: string, signal: AbortSignal) {
    const response = await this.#fetch(avatarUrl(value), {
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      headers: { Accept: "image/png,image/jpeg,image/webp,image/gif", ...(etag && { "If-None-Match": etag }) },
    });

    const headers = new Headers(response.headers);

    if (response.status === 304) return { status: 304, headers, value: null };
    const mime = headers.get("content-type")?.split(";")[0] ?? "";
    const reader = response.body?.getReader();

    if (!response.ok || !reader || !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(mime)) {
      await reader?.cancel();
      throw new ConnectError("Avatar unavailable", Code.Unavailable);
    }

    const parts: Uint8Array[] = [];
    let size = 0;

    try {
      for (;;) {
        const part = await reader.read();

        if (part.done) break;
        size += part.value.byteLength;

        if (size > 131_072) throw new ConnectError("Avatar unavailable", Code.ResourceExhausted);
        parts.push(part.value);
      }
    } finally {
      await reader.cancel();
    }

    return {
      status: response.status,
      headers,
      value: { dataUrl: `data:${mime};base64,${Buffer.concat(parts).toString("base64")}` },
    };
  }
  attachment(value: string, etag: string, signal: AbortSignal, token: string) {
    return imageHttp(value, etag, signal, this.#fetch, token);
  }
  async request(path: string, init: RequestInit, secrets: readonly string[] = []) {
    const result = await this.detailed(path, init, secrets);

    if (!result.value) throw new GitHubHttpFailure(200, 0, undefined, "invalid_response");

    return result.value;
  }
  post(path: string, fields: Record<string, string>) {
    return this.request(path, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields),
    });
  }
  get(path: string, token: string, signal?: AbortSignal, secrets: readonly string[] = []) {
    return this.request(path, { headers: { Authorization: `Bearer ${token}` }, ...(signal && { signal }) }, [
      token,
      ...secrets,
    ]);
  }
}
