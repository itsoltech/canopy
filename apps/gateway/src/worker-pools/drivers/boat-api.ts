import { Schema } from "effect";

const ok = Schema.Literal(true);
const sandboxId = Schema.String.check(Schema.isPattern(/^bx_[23456789abcdefghjkmnpqrstuvwxyz]{8}$/));

const sandbox = Schema.Struct({
  id: sandboxId,
  state: Schema.String,
  labels: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  access: Schema.optional(Schema.String),
  visibility: Schema.optional(Schema.NullOr(Schema.String)),
  snapshotAvailable: Schema.optional(Schema.Boolean),
  monitoring: Schema.optional(Schema.Boolean),
  snapshots: Schema.optional(Schema.Boolean),
  holdsCreatorLogins: Schema.optional(Schema.Boolean),
  ttlSeconds: Schema.optional(Schema.NullOr(Schema.Number)),
  dataExpiredAt: Schema.optional(Schema.NullOr(Schema.String)),
  stop: Schema.optional(Schema.NullOr(Schema.Struct({ id: Schema.optional(Schema.String), status: Schema.String }))),
});

export type Sandbox = typeof sandbox.Type;

export const isSandboxId = Schema.is(sandboxId);
export const info = Schema.Struct({ ok, sandbox });
export const list = Schema.Struct({ ok, sandboxes: Schema.Array(sandbox) });
export const action = Schema.Struct({ ok, id: sandboxId, status: Schema.String });

export const savedSnapshot = Schema.Struct({
  ok,
  snapshot: Schema.Struct({ name: Schema.String, status: Schema.Literals(["saving", "ready", "failed"]) }),
});

export const result = Schema.Struct({
  ok,
  success: Schema.Boolean,
  exitCode: Schema.NullOr(Schema.Number),
  timedOut: Schema.Boolean,
});

export const deletion = Schema.Struct({
  ok,
  operation: Schema.Struct({
    id: Schema.String.check(Schema.isPattern(/^bdop_[a-f0-9]{32}$/)),
    targetId: sandboxId,
    status: Schema.String,
  }),
});

type RequestOptions = {
  method?: "POST" | "DELETE";
  headers?: Record<string, string>;
  body?: object;
  signal?: AbortSignal;
  timeoutMs?: number;
};

export class BoatError extends Error {
  constructor(readonly status: number) {
    super(`Boat request failed (HTTP ${status}).`);
  }
}

// Never repeat an enrollment after a timeout. Only sandbox_restoring guarantees that
// the command did not run, even though Boat already reported the machine ready.
const restoring = Schema.is(Schema.Struct({ code: Schema.Literal("sandbox_restoring") }));

async function send(path: string, init: RequestInit) {
  const url = `https://boat.dev/api/v1/${path}`;
  const response = await fetch(url, init);

  if (response.status !== 409 || !path.endsWith("/commands")) return response;
  const seconds = Number(response.headers.get("Retry-After") ?? 3);

  if (!restoring(await response.json()) || !Number.isInteger(seconds) || seconds < 0 || seconds > 10)
    throw new BoatError(response.status);
  await Bun.sleep(seconds * 1000);

  return fetch(url, init);
}

// Never propagate request options, response bodies, or schema errors. Even a successful
// GET can contain secret-bearing desktop and VNC URLs.
export function boatApi(apiKey: string, parent?: AbortSignal) {
  return async function request<T>(path: string, schema: Schema.Decoder<T>, options: RequestOptions = {}) {
    if (!apiKey) throw new Error("Boat requires an API key.");
    const signals = [AbortSignal.timeout(options.timeoutMs ?? 15_000)];

    if (parent) signals.push(parent);

    if (options.signal) signals.push(options.signal);
    const signal = AbortSignal.any(signals);

    try {
      const response = await send(path, {
        method: options.method ?? "GET",
        redirect: "error",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", ...options.headers },
        ...(options.body && { body: JSON.stringify(options.body) }),
        signal,
      });

      if (!response.ok) {
        await response.body?.cancel();

        throw new BoatError(response.status);
      }

      return Schema.decodeUnknownSync(schema)(await response.json());
    } catch (error) {
      if (error instanceof BoatError) throw error;

      throw new Error(signal.aborted ? "Boat request timed out." : "Could not read the Boat response.");
    }
  };
}
