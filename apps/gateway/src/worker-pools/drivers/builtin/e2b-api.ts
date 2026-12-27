import { readAllBytes } from "@connectrpc/connect/protocol";
import { Schema } from "effect";
import { LaunchRejected, type ManagedAccess, type PoolTemplate } from "../../driver.ts";

export type Send = (request: Request) => Promise<Response>;

const failure = Schema.Struct({ code: Schema.Int, message: Schema.String });

const privateTemplate = Schema.Struct({
  templateID: Schema.String,
  public: Schema.Literal(false),
  isDefault: Schema.Literal(false),
  defaultBuild: Schema.optionalKey(Schema.Struct({ buildID: Schema.String })),
});

// E2B also accepts composite IDs with a hyphen and silently ignores the suffix.
// Pin only canonical sandbox IDs returned by the API.
export const sandboxId = Schema.String.check(Schema.isPattern(/^[a-z0-9]{1,63}$/));
const identity = Schema.Struct({ sandboxID: sandboxId, templateID: Schema.String });

const tagged = Schema.Struct({
  ...identity.fields,
  metadata: Schema.Struct({
    "canopy-job": Schema.String,
    "canopy-pool": Schema.String,
    "canopy-allocation": Schema.String,
  }),
});

const inventory = Schema.Array(tagged).check(Schema.isMaxLength(1));

export const details = Schema.Struct({
  ...tagged.fields,
  state: Schema.Literals(["running", "paused"]),
  pauseMode: Schema.optionalKey(Schema.String),
  envdUnresponsiveAtPause: Schema.optionalKey(Schema.Boolean),
});

export const workerDetails = Schema.Struct({
  ...details.fields,
  cpuCount: Schema.Int,
  memoryMB: Schema.Int,
  endAt: Schema.String,
  volumeMounts: Schema.optionalKey(Schema.Tuple([])),
  network: Schema.Struct({ allowPublicTraffic: Schema.Literal(false) }),
  lifecycle: Schema.Struct({ onTimeout: Schema.Literal("pause"), autoResume: Schema.Literal(false) }),
});

// Only the hosted production domains supported by envd's sandbox router.
const session = Schema.Struct({
  ...identity.fields,
  domain: Schema.optionalKey(Schema.NullOr(Schema.Literals(["e2b.app", "e2b.dev", "e2b.pro", "foxtrot-2.e2b.dev"]))),
  envdVersion: Schema.String.check(Schema.makeFilter((version) => Bun.semver.satisfies(version, ">=0.3.0"))),
  envdAccessToken: Schema.String.check(Schema.isPattern(/^[!-~]{1,8192}$/)),
});

export type Session = typeof session.Type;

class Missing extends Error {}

type Options = { method: "DELETE" | "POST"; statuses: number[]; body?: Schema.JsonObject; job?: string };

export function e2bApi(template: PoolTemplate, access: ManagedAccess, send: Send, signal?: AbortSignal) {
  const { image, cpus, memoryMb, ttlMinutes } = template;
  const key = access.credentials["apiKey"];
  const build = access.settings["build"];

  async function request<T>(path: string, schema: Schema.Decoder<T>, options?: Options): Promise<T> {
    const timeout = AbortSignal.timeout(options ? 25_000 : 5_000);
    const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;

    try {
      deadline.throwIfAborted();

      if (!key || !/^[!-~]{1,4096}$/.test(key) || access.infrastructure !== "e2b") throw new Error();

      const response = await send(
        new Request("https://api.e2b.app/" + path, {
          method: options?.method ?? "GET",
          signal: deadline,
          redirect: "error",
          credentials: "omit",
          headers: {
            "X-API-Key": key,
            "Content-Type": "application/json",
            ...(options?.job && { "Idempotency-Key": options.job }),
          },
          ...(options?.body && { body: JSON.stringify(options.body) }),
        }),
      );

      const { status, body } = response;
      const data = body ? Buffer.from(await readAllBytes(body, 256 * 1024)).toString("utf8") : "null";

      if (!response.ok) {
        if (Schema.decodeUnknownSync(Schema.fromJsonString(failure))(data).code !== status) throw new Error();

        if (!options && status === 404) throw new Missing();

        // 409 and 422 include in-progress and unknown idempotency outcomes.
        if (options?.job && [400, 401, 403, 404, 429].includes(status)) throw new LaunchRejected();
        throw new Error();
      }

      if (response.headers.get("x-next-token") || !(options?.statuses ?? [200]).includes(status)) throw new Error();

      return Schema.decodeUnknownSync(Schema.fromJsonString(schema))(data);
    } catch (error) {
      // The response, schema errors and abort reasons can all contain credentials.
      if (deadline.aborted) throw new Error("E2B request interrupted.");

      if (error instanceof Missing || error instanceof LaunchRejected) throw error;

      throw new Error("Could not verify the E2B response.");
    }
  }

  return {
    async checkTemplate(checkBuild = false) {
      if (!/^[a-z0-9][a-z0-9._-]*$/i.test(image) || !build || template.size)
        throw new Error("Invalid E2B template settings.");

      const info = await request("v2/templates/" + image, privateTemplate);

      if (info.templateID !== image || (checkBuild && info.defaultBuild?.buildID !== build))
        throw new Error("E2B template or build changed.");
    },
    async list(job: string) {
      const query = new URLSearchParams({ metadata: "canopy-job=" + job, limit: "2" });

      return (await request("v2/sandboxes?" + query, inventory))[0];
    },
    async get<T extends typeof details.Type>(id: string, schema: Schema.Decoder<T>) {
      if (id === key) throw new Error("Invalid E2B sandbox ID.");

      try {
        return await request("sandboxes/" + id, schema);
      } catch (error) {
        if (error instanceof Missing) return;
        throw error;
      }
    },
    async launch(metadata: typeof tagged.Type.metadata) {
      return request("v2/sandboxes", identity, {
        method: "POST",
        statuses: [201],
        job: metadata["canopy-job"],
        body: {
          templateID: image,
          cpuCount: cpus,
          memoryMB: memoryMb,
          timeout: ttlMinutes * 60,
          metadata,
          network: { allowPublicTraffic: false },
          autoPause: true,
          autoPauseMemory: true,
          autoResume: { enabled: false },
        },
      });
    },
    async connect(id: string, timeout: number) {
      const box = await request("v2/sandboxes/" + id + "/connect", session, {
        method: "POST",
        statuses: [200, 201],
        body: { timeout },
      });

      if (box.sandboxID !== id || box.templateID !== image || box.envdAccessToken === key)
        throw new Error("Unexpected E2B session.");

      return box;
    },
    pause: (id: string) =>
      request("sandboxes/" + id + "/pause", Schema.Null, {
        method: "POST",
        statuses: [204],
        body: { memory: true, requireHealthyGuest: true },
      }),
    destroy: (id: string) => request("sandboxes/" + id, Schema.Null, { method: "DELETE", statuses: [204] }),
  };
}
