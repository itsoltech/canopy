import { Schema } from "effect";
import { randomBytes } from "node:crypto";
import { InvalidError } from "../../../errors.ts";
import { LaunchRejected, type ManagedAccess, type PoolDriver, type PoolTemplate } from "../../driver.ts";
import { poolJobId } from "../enrollment.ts";
import { daytonaApi, DaytonaError, type DaytonaApi, type DaytonaFetch } from "./daytona-api.ts";
import { checkConnection, runGuest } from "./daytona-guest.ts";

const image = Schema.Struct({
  id: Schema.String,
  class: Schema.Literal("linux"),
  status: Schema.Literal("ready"),
  platform: Schema.Literal(false),
  region_id: Schema.String,
  region_ids: Schema.Array(Schema.String),
});

const sandboxId = Schema.String.check(Schema.isPattern(/^sbx_[a-zA-Z0-9_-]{1,128}$/));
const operation = Schema.Struct({ id: sandboxId });

const identity = Schema.Struct({
  id: sandboxId,
  name: Schema.String,
  labels: Schema.Record(Schema.String, Schema.String),
});

const page = Schema.Struct({
  sandboxes: Schema.Array(identity),
  next_cursor: Schema.optionalKey(Schema.Null),
  total: Schema.Int,
  total_relation: Schema.Literal("eq"),
});

// Cleanup still needs to work if the image or the launch settings no longer match.
const details = Schema.Struct({ ...identity.fields, status: Schema.NonEmptyString });

const guest = Schema.is(
  Schema.Struct({
    class: Schema.Literal("linux"),
    persistent: Schema.Literal(true),
    spot: Schema.Literal(false),
    user: Schema.Literal("canopy"),
    region_id: Schema.String,
    image: Schema.Struct({ id: Schema.String }),
    cpu: Schema.Number,
    cores_max: Schema.Number,
    memory_mib: Schema.Int,
    memory_max_mib: Schema.Int,
    disk_mib: Schema.Int,
    disk_max_mib: Schema.Int,
    lifecycle_policy: Schema.Struct({
      timeout_seconds: Schema.Int,
      on_timeout: Schema.Literal("pause"),
      idle_expiry_seconds: Schema.optionalKey(Schema.NullOr(Schema.Literal(-1))),
      wake_on_request: Schema.Literal(false),
    }),
  }),
);

function allocation(resource: string, pending = false) {
  const [kind, job, nonce, id, ...extra] = resource.split(":");

  if (
    !job ||
    !nonce ||
    !/^[a-f0-9]{32}$/.test(nonce) ||
    extra.length ||
    (pending ? kind !== "daytona-pending" || id !== undefined : kind !== "daytona" || !Schema.is(sandboxId)(id))
  )
    throw new Error("Invalid Daytona reservation.");

  return { job: poolJobId(job), nonce, id };
}

type Allocation = ReturnType<typeof allocation>;

function checkOwner(box: typeof identity.Type, pool: string, job: Allocation) {
  if (
    (job.id && box.id !== job.id) ||
    box.name !== "canopy-" + job.job ||
    box.labels["canopy-job"] !== job.job ||
    box.labels["canopy-pool"] !== pool ||
    box.labels["canopy-allocation"] !== job.nonce
  )
    throw new Error("This Daytona sandbox doesn’t belong to the pool allocation.");
}

async function search(api: DaytonaApi, job: string) {
  const params = new URLSearchParams({ labels: JSON.stringify({ "canopy-job": job }), limit: "2" });
  const result = await api.request(`/sandboxes/search?${params}`, page);

  if (result.total !== result.sandboxes.length || result.total > 1) throw new Error("Ambiguous Daytona allocation.");

  return result.sandboxes[0];
}

async function get(api: DaytonaApi, pool: string, job: Allocation, wait?: "running" | "paused" | "deleted") {
  if (!job.id) throw new Error("Daytona hasn’t confirmed this allocation.");
  const query = wait ? `?wait_exact=${wait}&timeout_ms=60000` : "";

  try {
    const data = await api.request(`/sandboxes/${job.id}${query}`, Schema.JsonObject, {
      timeoutMs: wait ? 65_000 : 8000,
    });

    if (!Schema.is(details)(data)) throw new Error("Invalid Daytona sandbox.");
    checkOwner(data, pool, job);

    return data;
  } catch (error) {
    if (error instanceof DaytonaError && error.missing) return;

    throw error;
  }
}

// Search is eventually consistent. Never consider an empty page proof of deletion.
async function recover(api: DaytonaApi, pool: string, job: Allocation) {
  const match = await search(api, job.job);

  if (!match) return;
  checkOwner(match, pool, job);

  return get(api, pool, { ...job, id: match.id });
}

function state(box: Awaited<ReturnType<typeof get>>) {
  if (!box || box.status === "deleted") return "missing";

  if (box.status === "paused" || box.status === "stopped") return "stopped";

  if (box.status === "running") return "running";

  if (box.status === "lost" || box.status === "failed") throw new Error("Daytona reported a sandbox failure.");

  return "pending";
}

function plan(template: PoolTemplate, access: ManagedAccess) {
  const { cpus, memoryMb, ttlMinutes, image, size } = template;
  const region = access.settings["region"];
  const gib = Number(access.settings["diskGiB"]);
  const disk = gib * 1024;

  if (
    size ||
    !/^img_[a-zA-Z0-9_-]+$/.test(image) ||
    !region ||
    !/^[a-z0-9][a-z0-9._-]*$/i.test(region) ||
    !Number.isSafeInteger(gib) ||
    disk <= 0 ||
    disk > 2_147_483_647
  )
    throw new Error("Invalid Daytona pool settings.");

  return {
    image,
    region_id: region,
    persistent: true,
    spot: false,
    user: "canopy",
    cpu: cpus / 2,
    cores_max: cpus / 2,
    memory_mib: memoryMb,
    memory_max_mib: memoryMb,
    disk_mib: disk,
    disk_max_mib: disk,
    lifecycle_policy: {
      timeout_seconds: ttlMinutes * 60,
      on_timeout: "pause",
      idle_expiry_seconds: -1,
      wake_on_request: false,
    },
    wait_seconds: 0,
    create_timeout_seconds: 60,
  };
}

function verify(box: Awaited<ReturnType<typeof get>>, expected: ReturnType<typeof plan>) {
  if (
    !box ||
    !guest(box) ||
    box.image.id !== expected.image ||
    box.region_id !== expected.region_id ||
    box.cpu !== expected.cpu ||
    box.cores_max !== expected.cores_max ||
    box.memory_mib !== expected.memory_mib ||
    box.memory_max_mib !== expected.memory_max_mib ||
    box.disk_mib !== expected.disk_mib ||
    box.disk_max_mib !== expected.disk_max_mib ||
    box.lifecycle_policy.timeout_seconds !== expected.lifecycle_policy.timeout_seconds
  )
    throw new Error("Daytona didn’t confirm the requested image, limits or lifecycle.");

  return box;
}

async function change(api: DaytonaApi, id: string, action: "pause" | "resume" | "delete") {
  const result =
    action === "delete"
      ? await api.request(`/sandboxes/${id}`, operation, { method: "DELETE" })
      : await api.request(`/sandboxes/${id}/${action}`, operation, { method: "POST" });

  if (result.id !== id) throw new Error("Daytona returned a different sandbox.");
}

async function launch(api: DaytonaApi, pool: string, job: Allocation, expected: ReturnType<typeof plan>) {
  const name = "canopy-" + job.job;
  const labels = { name, "canopy-job": job.job, "canopy-pool": pool, "canopy-allocation": job.nonce };

  try {
    return await api.request("/sandboxes", operation, {
      method: "POST",
      headers: { "Idempotency-Key": job.job, "X-Daytona-Region": expected.region_id },
      body: { ...expected, name, labels },
    });
  } catch (error) {
    if (error instanceof DaytonaError && error.declined) throw new LaunchRejected();

    throw error;
  }
}

export function daytona(
  template: PoolTemplate,
  access: ManagedAccess,
  signal?: AbortSignal,
  send: DaytonaFetch = fetch,
): PoolDriver {
  const pool = template.id;
  const connect = (timeout?: number) => daytonaApi(access, send, signal, timeout);
  const pending = (resource: string) => resource.startsWith("daytona-pending:");

  async function checkImage() {
    const expected = plan(template, access);
    const api = await connect(30_000);
    const found = await api.request(`/images/${expected.image}?id_only=true`, image);

    if (found.id !== expected.image || ![found.region_id, ...found.region_ids].includes(expected.region_id))
      throw new Error("Daytona image unavailable in this region.");

    return api;
  }

  return {
    withSignal: (next) => daytona(template, access, next, send),
    async probe() {
      try {
        await checkImage();
      } catch {
        throw new InvalidError(
          "Canopy couldn’t verify the Daytona image. Check the API key, project, region and image ID.",
        );
      }

      return "Canopy reached Daytona and verified the Linux image.";
    },
    reservation: {
      durable: true,
      initial: "daytona-new",
      pending,
      async reserve(id) {
        const job = poolJobId(id);
        const api = await checkImage();

        if (await search(api, job)) throw new Error("This Daytona job already has a sandbox.");

        return `daytona-pending:${job}:${randomBytes(16).toString("hex")}`;
      },
      async resolve(pending) {
        const job = allocation(pending, true);
        const box = await recover(await connect(), pool, job);

        if (!box) return;

        return `daytona:${job.job}:${job.nonce}:${box.id}`;
      },
    },
    async create(id, reservation) {
      const job = allocation(reservation ?? "", true);

      if (id !== job.job) throw new Error("Daytona reservation mismatch.");
      const expected = plan(template, access);
      const api = await connect();
      const created = await launch(api, pool, job, expected);
      const box = await get(api, pool, { ...job, id: created.id }, "running");

      if (state(box) !== "running") throw new Error("Daytona didn’t start the sandbox.");
      verify(box, expected);

      return `daytona:${id}:${job.nonce}:${created.id}`;
    },
    async inspect(resource) {
      const api = await connect(15_000);

      if (pending(resource)) {
        const box = await recover(api, pool, allocation(resource, true));

        return box ? state(box) : "pending";
      }

      return state(await get(api, pool, allocation(resource)));
    },
    async enroll(resource, token, network) {
      checkConnection(template, network, token);
      const api = await connect();
      const box = verify(await get(api, pool, allocation(resource)), plan(template, access));

      if (box.status !== "running") throw new Error("Daytona sandbox is not running.");
      await runGuest(api, template, box.id, network, token);
    },
    async start(resource, network) {
      checkConnection(template, network);
      const api = await connect();
      const job = allocation(resource);
      const expected = plan(template, access);
      let box = verify(await get(api, pool, job), expected);

      if (box.status === "paused") {
        await change(api, box.id, "resume");
        box = verify(await get(api, pool, job, "running"), expected);
      }

      if (box.status !== "running") throw new Error("Daytona couldn’t resume the paused sandbox.");
      await runGuest(api, template, box.id, network);
    },
    async stop(resource) {
      const api = await connect();
      const job = allocation(resource);
      const box = await get(api, pool, job);

      if (!box || state(box) === "missing" || state(box) === "stopped") return;

      if (box.status === "running") await change(api, box.id, "pause");

      if (state(await get(api, pool, job, "paused")) !== "stopped")
        throw new Error("Daytona didn’t confirm the pause.");
    },
    async destroy(resource) {
      // The lifecycle must persist a recovered ID before issuing DELETE.
      const job = allocation(resource);
      const api = await connect();
      const box = await get(api, pool, job);

      if (!box || box.status === "deleted") return;

      if (box.status !== "deleting") await change(api, box.id, "delete");

      if (state(await get(api, pool, job, "deleted")) !== "missing")
        throw new Error("Daytona didn’t confirm deletion.");
    },
  };
}
