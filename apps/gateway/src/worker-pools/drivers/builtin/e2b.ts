import { Schema } from "effect";
import { randomBytes } from "node:crypto";
import { InvalidError } from "../../../errors.ts";
import type { ManagedAccess, PoolDriver, PoolNetwork, PoolTemplate } from "../../driver.ts";
import { poolJobId } from "../enrollment.ts";
import { details, e2bApi, sandboxId, workerDetails, type Send } from "./e2b-api.ts";
import { checkConnection, guest } from "./e2b-guest.ts";

const pending = (resource: string) => resource.startsWith("e2b-pending:");

function allocation(resource: string, unconfirmed = false) {
  const [kind, job, nonce, id, ...extra] = resource.split(":");

  if (
    !job ||
    !nonce ||
    !/^[a-f0-9]{32}$/.test(nonce) ||
    extra.length ||
    (unconfirmed ? kind !== "e2b-pending" || id !== undefined : kind !== "e2b" || !Schema.is(sandboxId)(id))
  )
    throw new Error("Invalid E2B reservation.");

  return { job: poolJobId(job), nonce, id: id ?? "" };
}

type Allocation = ReturnType<typeof allocation>;

function pinned({ job, nonce }: Allocation, id: string) {
  return "e2b:" + job + ":" + nonce + ":" + id;
}

function verify(template: PoolTemplate, box: typeof workerDetails.Type | undefined, resume = false) {
  if (!box || box.cpuCount !== template.cpus || box.memoryMB !== template.memoryMb)
    throw new Error("E2B did not confirm the requested worker size.");

  if (box.state === "paused") {
    if (!resume || box.pauseMode !== "full" || box.envdUnresponsiveAtPause)
      throw new Error("E2B did not confirm a resumable worker.");
  } else {
    const remaining = Date.parse(box.endAt) - Date.now();

    if (!(remaining > 0 && remaining <= template.ttlMinutes * 60_000 + 5_000))
      throw new Error("E2B did not confirm the requested runtime limit.");
  }

  return box;
}

export function e2b(
  template: PoolTemplate,
  access: ManagedAccess,
  signal?: AbortSignal,
  send: Send = fetch,
): PoolDriver {
  const api = e2bApi(template, access, send, signal);

  function labels({ job, nonce }: Allocation) {
    return { "canopy-job": job, "canopy-pool": template.id, "canopy-allocation": nonce };
  }

  function check(job: Allocation, box: Pick<typeof details.Type, "sandboxID" | "templateID" | "metadata">) {
    if (
      (job.id && box.sandboxID !== job.id) ||
      box.templateID !== template.image ||
      box.metadata["canopy-job"] !== job.job ||
      box.metadata["canopy-pool"] !== template.id ||
      box.metadata["canopy-allocation"] !== job.nonce
    )
      throw new Error("The E2B sandbox doesn’t belong to this allocation.");
  }

  async function read<T extends typeof details.Type>(job: Allocation, schema: Schema.Decoder<T>) {
    const box = await api.get(job.id, schema);

    if (box) check(job, box);

    return box;
  }

  // An empty list cannot settle a lost create response. Once ownership has been
  // verified, the lifecycle persists the ID before DELETE so a retry can use it.
  async function discover(job: Allocation) {
    const box = await api.list(job.job);

    if (!box) return undefined;
    check(job, box);

    return read({ ...job, id: box.sandboxID }, details);
  }

  async function connect(resource: string, network?: PoolNetwork, token?: string) {
    const job = allocation(resource);
    checkConnection(template, network, token);
    await api.checkTemplate();
    const box = verify(template, await read(job, workerDetails), token === undefined);

    if (box.state === "running" && token === undefined && !network) return;

    // Connecting can only extend the TTL. Do not reset a running standby's clock.
    const session = await api.connect(job.id, box.state === "paused" ? template.ttlMinutes * 60 : 1);
    verify(template, await read(job, workerDetails));
    await guest(session, template, send, signal, network, token);
  }

  return {
    withSignal: (next) => e2b(template, access, next, send),
    async probe() {
      try {
        await api.checkTemplate(true);
      } catch {
        throw new InvalidError(
          "Canopy couldn’t verify the private E2B template. Check the API key, template ID and default build ID.",
        );
      }

      return "Canopy verified the private E2B template and its default build.";
    },
    reservation: {
      initial: "e2b-new",
      durable: true,
      pending,
      async resolve(resource) {
        const job = allocation(resource, true);
        await api.checkTemplate();
        const box = await discover(job);

        return box && pinned(job, box.sandboxID);
      },
      async reserve(id) {
        const job = poolJobId(id);
        await api.checkTemplate(true);

        if (await api.list(job)) throw new Error("This allocation already has an E2B sandbox.");

        return "e2b-pending:" + job + ":" + randomBytes(16).toString("hex");
      },
    },
    async create(id, reservation) {
      const job = allocation(reservation ?? "", true);

      if (job.job !== id) throw new Error("The E2B reservation is for a different job.");

      const box = await api.launch(labels(job));

      if (box.templateID !== template.image) throw new Error("E2B returned a different template.");

      verify(template, await read({ ...job, id: box.sandboxID }, workerDetails));

      return pinned(job, box.sandboxID);
    },
    async inspect(resource) {
      const job = allocation(resource, pending(resource));
      await api.checkTemplate();
      const box = job.id ? await read(job, details) : await discover(job);

      if (!box) return job.id ? "missing" : "pending";

      return box.state === "paused" ? "stopped" : "running";
    },
    enroll: (resource, token, network) => connect(resource, network, token),
    start: (resource, network) => connect(resource, network),
    async stop(resource) {
      const job = allocation(resource);
      await api.checkTemplate();
      const box = await read(job, details);

      // Even an unhealthy auto-pause must reach "stopped" so the owner can delete it.
      // Only start() needs a resumable snapshot when the sandbox was already paused.
      if (!box || box.state === "paused") return;
      await api.pause(job.id);
      const current = await read(job, details);

      if (current && (current.state !== "paused" || current.pauseMode !== "full" || current.envdUnresponsiveAtPause))
        throw new Error("E2B did not confirm a full pause.");
    },
    async destroy(resource) {
      // Only delete a persisted, confirmed ID. Retry discovery for unresolved reservations.
      const job = allocation(resource);
      await api.checkTemplate();

      if (!(await read(job, details))) return;

      await api.destroy(job.id);

      if (await read(job, details)) throw new Error("E2B did not confirm deletion.");
    },
  };
}
