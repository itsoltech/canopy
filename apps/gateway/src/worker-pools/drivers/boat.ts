import { InvalidError } from "../../errors.ts";
import type { PoolDriver, PoolNetwork, PoolTemplate } from "../driver.ts";
import {
  action,
  boatApi,
  BoatError,
  deletion,
  info,
  isSandboxId,
  list,
  result,
  savedSnapshot,
  type Sandbox,
} from "./boat-api.ts";
import { enrollmentArgs, poolJobId } from "./enrollment.ts";

type Request = ReturnType<typeof boatApi>;

export const jobLabel = "canopy.job";

async function checkSnapshot(request: Request, name: string) {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(name))
    throw new InvalidError("The snapshot name is invalid. Enter the name of a saved snapshot from your Boat account.");

  const { snapshot } = await request(`saved-snapshots/${name}`, savedSnapshot).catch((error) => {
    if (error instanceof BoatError) {
      if (error.status === 401) throw new InvalidError("Boat rejected the API key. Enter a valid Boat API key.");

      if (error.status === 403)
        throw new InvalidError("Boat denied access. Give the API key permission to read the saved snapshot.");

      if (error.status === 404)
        throw new InvalidError("Boat couldn’t find the saved snapshot. Check the name and the API key’s account.");

      if (error.status === 429) throw new InvalidError("Boat received too many requests. Wait a moment and retry.");
    }

    throw new InvalidError("Canopy couldn’t check the snapshot. Check the gateway’s connection to Boat and retry.");
  });

  if (snapshot.name !== name)
    throw new InvalidError("Boat returned a different snapshot. Check the saved snapshot name and retry.");

  if (snapshot.status === "saving") throw new InvalidError("Boat is still saving the snapshot. Wait and retry.");

  if (snapshot.status === "failed") throw new InvalidError("Boat couldn’t save the snapshot. Save it again in Boat.");

  return "Boat confirmed the saved snapshot is ready.";
}

export function launchOptions(template: PoolTemplate) {
  const ttlSeconds = template.ttlMinutes * 60;

  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > 2_592_000)
    throw new Error("Set a Boat auto-stop time of up to 30 days.");

  if (!["small", "default", "large", "xlarge"].includes(template.size)) throw new Error("Invalid Boat size.");

  return { type: template.size, ttlSeconds, noEnv: true };
}

function state(sandbox: Sandbox | undefined) {
  if (!sandbox || sandbox.dataExpiredAt) return "missing";

  if (sandbox.state === "archived") return "stopped";

  if (sandbox.state === "error") throw new Error("Boat reported a sandbox error.");

  if (["ready", "idle", "running"].includes(sandbox.state)) return "running";

  return "pending";
}

// A bare job UUID is sufficient for cleanup if create succeeded but its response was lost.
// Once the sandbox ID is persisted, never substitute another machine for the original.
export async function find(request: Request, resource: string) {
  const [allocation, id] = resource.split(":");
  const job = poolJobId(allocation ?? "");
  let sandbox: Sandbox | undefined;

  if (id === undefined) {
    const query = new URLSearchParams({ label: `${jobLabel}=${job}`, limit: "2" });
    const { sandboxes } = await request(`sandboxes?${query}`, list);

    if (sandboxes.length > 1) throw new Error("Multiple Boat sandboxes belong to this pool job.");
    sandbox = sandboxes[0];
  } else {
    if (!isSandboxId(id) || resource !== `${job}:${id}`) throw new Error("Invalid Boat sandbox ID.");

    try {
      sandbox = (await request(`sandboxes/${id}`, info)).sandbox;
    } catch (error) {
      if (error instanceof BoatError && error.status === 404) return;

      throw error;
    }
  }

  if (!sandbox || sandbox.state === "cancelled") return;

  if ((id && sandbox.id !== id) || sandbox.labels?.[jobLabel] !== job || (sandbox.access && sandbox.access !== "owner"))
    throw new Error("Boat sandbox does not belong to this pool job.");

  return sandbox;
}

async function create(request: Request, template: PoolTemplate, job: string) {
  const options = launchOptions(template);

  if (!template.image.trim() || template.image.startsWith("bsh_"))
    throw new Error("Choose a trusted Boat saved snapshot from your account.");
  const existing = await find(request, job);

  if (existing) return `${job}:${existing.id}`;

  try {
    const { sandbox } = await request("sandboxes", info, {
      method: "POST",
      headers: { "Idempotency-Key": job },
      body: {
        ...options,
        from: template.image,
        name: `canopy-pool-${job}`,
        labels: { [jobLabel]: job },
        visibility: "private",
        monitoring: false,
        snapshots: true,
      },
      timeoutMs: 60_000,
    });

    return `${job}:${sandbox.id}`;
  } catch (error) {
    // Boat deduplicates this key for 24 hours. Resolve an ambiguous response by label too.
    if (error instanceof BoatError && error.status < 500 && error.status !== 409) throw error;
    await Bun.sleep(1000);
    const recovered = await find(request, job);

    if (recovered) return `${job}:${recovered.id}`;

    throw error;
  }
}

export async function ready(
  request: Request,
  template: PoolTemplate,
  resource: string,
  resume: boolean,
  maximumTtl?: number,
) {
  const options = launchOptions(template);
  let sandbox = await find(request, resource);

  if (!sandbox || sandbox.dataExpiredAt) throw new Error("The Boat sandbox is missing.");

  if (sandbox.state === "archived" && resume) {
    await request(`sandboxes/${sandbox.id}/resume`, action, { method: "POST", body: options });
  } else if (sandbox.state === "archived" || sandbox.state === "archiving") {
    throw new Error("The Boat sandbox has stopped or is stopping.");
  }

  const deadline = Date.now() + 90_000;

  while (state(sandbox) !== "running" && Date.now() < deadline) {
    await Bun.sleep(1500);
    sandbox = await find(request, resource);

    if (!sandbox || sandbox.dataExpiredAt) throw new Error("The Boat sandbox is missing.");
  }

  if (state(sandbox) !== "running") throw new Error("Boat did not start in time.");

  if (sandbox.visibility === "shared" || sandbox.holdsCreatorLogins)
    throw new Error("Use a private Boat sandbox without account logins.");

  if (!sandbox.ttlSeconds || sandbox.ttlSeconds < 1 || sandbox.ttlSeconds > (maximumTtl ?? options.ttlSeconds)) {
    await request(`sandboxes/${sandbox.id}/stop`, action, { method: "POST" });

    throw new Error("Boat did not confirm the requested auto-stop limit.");
  }

  return sandbox.id;
}

async function command(request: Request, id: string, script: string, token?: string, timeoutSeconds = 40) {
  const response = await request(`sandboxes/${id}/commands`, result, {
    method: "POST",
    body: { command: script, user: "root", timeoutSeconds, ...(token !== undefined && { stdin: token + "\n" }) },
    timeoutMs: (timeoutSeconds + 10) * 1000,
  });

  if (response.timedOut || !response.success || response.exitCode !== 0)
    throw new Error("Could not start the Boat worker. Check the snapshot and gateway address.");
}

async function remove(request: Request, id: string) {
  let { operation } = await request(`sandboxes/${id}`, deletion, {
    method: "DELETE",
    headers: { "X-Ascii-Confirm-Delete": id },
  });

  const deadline = Date.now() + 60_000;

  while (operation.targetId === id && operation.status !== "blocked") {
    if (operation.status === "completed") return;

    if (Date.now() >= deadline) break;
    await Bun.sleep(2000);
    operation = (await request(`deletion-operations/${operation.id}`, deletion)).operation;
  }

  throw new Error("Boat did not confirm deletion. Check the deletion operation in Boat.");
}

export function boatDriver(
  template: PoolTemplate,
  apiKey: string,
  request = boatApi(apiKey),
  connect?: (resource: string, resume: boolean) => Promise<void>,
): PoolDriver {
  async function prepareNetwork(resource: string, id: string, resume: boolean, network?: PoolNetwork) {
    if (connect) return connect(resource, resume);

    if (!template.tailscale) return;
    const machine = await find(request, resource);

    if (
      !network ||
      !machine ||
      machine.id !== id ||
      machine.access !== "owner" ||
      (machine.visibility !== "private" && machine.visibility !== null) ||
      machine.holdsCreatorLogins !== false ||
      machine.monitoring === true
    )
      throw new InvalidError("Boat couldn’t confirm the private snapshot. Check the worker connection.");
    await command(
      request,
      id,
      "systemd-run --quiet --scope runuser -u canopy -- /usr/local/bin/canopy-worker pool-network >/dev/null 2>&1",
      JSON.stringify(network),
      65,
    );
  }

  return {
    async probe() {
      if (!apiKey) throw new InvalidError("The Boat API key is missing. Enter a Boat API key.");

      return checkSnapshot(request, template.image);
    },
    async create(id) {
      const resource = await create(request, template, poolJobId(id));
      await ready(request, template, resource, false);

      return resource;
    },
    async inspect(resource) {
      return state(await find(request, resource));
    },
    async enroll(resource, token, network) {
      const route = template.tailscale ? { ...template, gatewayUrl: "https://127.0.0.1:9443" } : template;

      const args = [...enrollmentArgs(route), ...(template.tailscale ? ["--fixed-route"] : [])]
        .map((arg) => `'${arg.replaceAll("'", "'\\''")}'`)
        .join(" ");

      const id = await ready(request, template, resource, false);

      await prepareNetwork(resource, id, false, network);

      const script = [
        "systemctl cat canopy-worker.service >/dev/null",
        "runuser -u canopy -- test -w /workspace",
        `runuser -u canopy -- ${args} >/dev/null 2>&1`,
        template.tailscale ? "systemctl start canopy-worker.service" : "systemctl enable --now canopy-worker.service",
        "systemctl is-active --quiet canopy-worker.service",
      ].join(" && ");

      await command(request, id, script, token);
    },
    async setup(resource) {
      const sandbox = await find(request, resource);

      if (!sandbox || state(sandbox) !== "running") throw new Error("Cannot prepare the stopped worker.");
      await command(
        request,
        sandbox.id,
        "runuser -u canopy -- /bin/sh -ec 'cd /workspace/project && exec /usr/local/bin/canopy-setup' >/dev/null 2>&1",
        undefined,
        180,
      );
    },
    async start(resource, network) {
      const id = await ready(request, template, resource, true);

      await prepareNetwork(resource, id, true, network);
      // Warm resumes may preserve the process. Starting an active unit is idempotent.
      await command(
        request,
        id,
        "systemctl start canopy-worker.service && systemctl is-active --quiet canopy-worker.service",
      );
    },
    async stop(resource) {
      const sandbox = await find(request, resource);

      if (!sandbox || sandbox.state === "archived") return;
      await request(`sandboxes/${sandbox.id}/stop`, action, { method: "POST" });
      const deadline = Date.now() + 90_000;

      while (Date.now() < deadline) {
        await Bun.sleep(1500);
        const current = await find(request, resource);

        if (!current || current.state === "archived") return;

        if (current.stop?.status === "failed" || current.stop?.status === "superseded") break;
      }

      throw new Error("Boat did not confirm that the sandbox stopped.");
    },
    async destroy(resource) {
      const sandbox = await find(request, resource);

      if (sandbox) await remove(request, sandbox.id);
    },
  };
}
