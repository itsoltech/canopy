import { Schema } from "effect";
import type { ManagedAccess } from "../../driver.ts";

export type DaytonaFetch = (url: string, init: RequestInit) => Promise<Response>;

const origin = "https://api.daytona.com";

export class DaytonaError extends Error {
  constructor(
    status: number,
    readonly missing: boolean,
    readonly declined: boolean,
  ) {
    super(`Daytona request failed (HTTP ${status}).`);
  }
}

// Conflict and transport errors can leave a billable sandbox behind. Only
// recognize explicit API refusals, never an intermediary's HTTP status alone.
const refusals = new Map([
  [400, ["BAD_REQUEST", "CREATE_TTL_OUT_OF_RANGE"]],
  [401, ["UNAUTHORIZED"]],
  [402, ["ORG_SUSPENDED", "PROJECT_BUDGET_EXCEEDED"]],
  [403, ["FORBIDDEN", "FEATURE_NOT_ENABLED"]],
  [404, ["IMAGE_NOT_FOUND", "NOT_FOUND"]],
  [413, ["CREATE_BODY_TOO_LARGE", "PAYLOAD_TOO_LARGE"]],
  [422, ["UNPROCESSABLE_ENTITY"]],
  [429, ["RATE_LIMITED", "LIMIT_EXCEEDED"]],
]);

const failure = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ code: Schema.String })));

type Options = {
  method?: "POST" | "DELETE";
  headers?: Record<string, string>;
  body?: object;
  timeoutMs?: number;
};

async function read<T>(response: Response, schema: Schema.Decoder<T>) {
  const chunks: Uint8Array[] = [];
  let length = 0;

  if (response.body) {
    for await (const chunk of response.body) {
      length += chunk.byteLength;

      if (length > 512 * 1024) throw new Error("Daytona response too large.");
      chunks.push(chunk);
    }
  }

  const data = response.status === 204 ? "null" : Buffer.concat(chunks).toString("utf8");

  if (!response.ok) {
    const { status } = response;
    const { code } = failure(data);
    throw new DaytonaError(
      status,
      status === 404 && code === "NOT_FOUND",
      refusals.get(status)?.includes(code) ?? false,
    );
  }

  return Schema.decodeUnknownSync(Schema.fromJsonString(schema))(data);
}

function client(base: string, bearer: string, send: DaytonaFetch, deadline: AbortSignal) {
  return async function request<T>(path: string, schema: Schema.Decoder<T>, options: Options = {}) {
    const signal = AbortSignal.any([deadline, AbortSignal.timeout(options.timeoutMs ?? 8000)]);

    try {
      signal.throwIfAborted();

      const response = await send(base + path, {
        method: options.method ?? "GET",
        redirect: "error",
        credentials: "omit",
        headers: { Authorization: "Bearer " + bearer, "Content-Type": "application/json", ...options.headers },
        ...(options.body && { body: JSON.stringify(options.body) }),
        signal,
      });

      return await read(response, schema);
    } catch (error) {
      if (error instanceof DaytonaError) throw error;

      // Transport failures and schema errors can contain credentials or guest output.
      throw new Error(signal.aborted ? "Daytona request interrupted." : "Invalid Daytona response.");
    }
  };
}

const key = Schema.Struct({ project_id: Schema.NonEmptyString });

const noSecrets = Schema.Struct({
  secrets: Schema.Tuple([]),
  bindings: Schema.optionalKey(Schema.NullOr(Schema.Tuple([]))),
  status: Schema.optionalKey(Schema.NullOr(Schema.Literal("applied"))),
});

const grant = Schema.Struct({
  access_token: Schema.String.check(Schema.isPattern(/^[!-~]{1,16384}$/)),
  token_type: Schema.Literal("Bearer"),
  operations: Schema.Tuple([Schema.Literal("toolbox:exec")]),
  ports: Schema.Tuple([]),
});

export async function daytonaApi(access: ManagedAccess, send: DaytonaFetch, parent?: AbortSignal, timeout = 180_000) {
  const credential = access.credentials["apiKey"];

  if (access.infrastructure !== "daytona" || !credential || !/^[!-~]{1,4096}$/.test(credential))
    throw new Error("Invalid Daytona API key.");

  const limit = AbortSignal.timeout(timeout);
  const deadline = parent ? AbortSignal.any([parent, limit]) : limit;
  const request = client(origin, credential, send, deadline);
  const current = await request("/api-keys/current", key);

  if (current.project_id !== access.settings["project"]) throw new Error("Unexpected Daytona project.");

  return {
    request,
    async toolbox(id: string) {
      await request(`/sandboxes/${id}/secrets`, noSecrets);

      // The project API key never leaves the control plane.
      const token = await request(`/sandboxes/${id}/access-token`, grant, {
        method: "POST",
        body: { operations: ["toolbox:exec"], ports: [], ttl_seconds: 180 },
      });

      if (token.access_token === credential) throw new Error("Invalid Daytona sandbox token.");

      // Pin the hosted toolbox_url published by https://api.daytona.com/config.
      // A region owner can choose the sandbox's toolbox_proxy_url.
      return client(`${origin}/toolbox/${id}`, token.access_token, send, deadline);
    },
  };
}

export type DaytonaApi = Awaited<ReturnType<typeof daytonaApi>>;
