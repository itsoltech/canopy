import {
  dockerDriver as engineDriver,
  DockerNetworkError,
  DockerProbeError,
  poolJobId,
  validDockerNetwork,
} from "@canopy/process-governor/docker-pool";
import { InvalidError } from "../../errors.ts";
import { requireRemoteDocker } from "../docker-host.ts";
import type { ManagedAccess, PoolDriver, PoolNetwork, PoolTemplate } from "../driver.ts";
import { PoolNetworkError } from "../network-error.ts";
import type { PoolStore } from "../store.ts";
import { remoteDockerRun } from "./docker-remote.ts";
import { workerDocker } from "./docker-worker.ts";

function route(store: PoolStore, t: PoolTemplate, access?: ManagedAccess, signal?: AbortSignal) {
  switch (access?.settings["dockerHost"] ?? "gateway") {
    case "gateway": {
      const addHostGateway =
        process.platform === "linux" && !t.tailscale && URL.parse(t.gatewayUrl)?.hostname === "host.docker.internal";

      return (engine: string) => engineDriver({ ...t, addHostGateway }, undefined, engine, signal);
    }

    case "worker":
      return (engine: string) => workerDocker(store, access!, t, engine, signal);
    case "ssh":
    case "tls": {
      requireRemoteDocker();
      const run = remoteDockerRun(access!, signal);

      return (engine: string) => engineDriver(t, run, engine);
    }

    default:
      throw new InvalidError("Choose a supported Docker host.");
  }
}

const pinned = /^docker(-pending)?:([0-9a-f]{64}):([^:]+)$/;

export function dockerDriver(
  store: PoolStore,
  t: PoolTemplate,
  access?: ManagedAccess,
  signal?: AbortSignal,
): PoolDriver {
  const open = route(store, t, access, signal);

  // The job can belong to a standby lease that was handed off to a later request.
  function target(resource: string) {
    const match = pinned.exec(resource);

    if (!match) {
      // Legacy local containers were stored by name or by bare job ID on uncertain creation.
      if ((access?.settings["dockerHost"] ?? "gateway") !== "gateway")
        throw new Error("Missing Docker engine identity.");
      poolJobId(resource.replace(/^canopy-pool-/, ""));

      return { driver: open(""), name: resource };
    }

    return { driver: open(match[2]!), name: "canopy-pool-" + poolJobId(match[3]!) };
  }

  async function connect(resource: string, network?: PoolNetwork, token?: string) {
    // Neither a pending reservation nor a legacy unpinned name can receive a join key.
    if (network ? !t.tailscale || !validDockerNetwork(network) || !resource.startsWith("docker:") : t.tailscale)
      throw new PoolNetworkError("Canopy couldn’t verify the Docker worker. Check the pool’s Tailscale connection.");

    const { driver, name } = target(resource);

    try {
      if (token === undefined) await driver.start(name, network);
      else await driver.enroll(name, token, network);
    } catch (error) {
      if (error instanceof DockerNetworkError) throw new PoolNetworkError(error.message);
      throw error;
    }
  }

  return {
    withSignal: (signal) => dockerDriver(store, t, access, signal),
    async probe() {
      try {
        return await open("").probe();
      } catch (error) {
        if (error instanceof InvalidError) throw error;

        if (error instanceof DockerProbeError) throw new InvalidError(error.message);
        throw new InvalidError("Couldn’t identify the Docker engine. Check the host and Docker permissions.");
      }
    },
    reservation: {
      initial: "docker-unallocated",
      pending: (resource) => resource.startsWith("docker-pending:"),
      async reserve(id) {
        const engine = await open("").identity();

        if (!/^[a-f0-9]{64}$/.test(engine)) throw new Error("Missing Docker engine identity.");

        return "docker-pending:" + engine + ":" + poolJobId(id);
      },
    },
    async create(id, reservation) {
      const match = pinned.exec(reservation ?? "");

      if (!match?.[1] || match[3] !== poolJobId(id)) throw new Error("Invalid Docker reservation.");
      const engine = match[2]!;

      if ((await open(engine).create(id)) !== "canopy-pool-" + id) throw new Error("Unexpected Docker container.");

      return "docker:" + engine + ":" + id;
    },
    enroll: (resource, token, network) => connect(resource, network, token),
    setup(resource) {
      const { driver, name } = target(resource);

      return driver.setup(name);
    },
    start: (resource, network) => connect(resource, network),
    stop(resource) {
      const { driver, name } = target(resource);

      return driver.stop(name);
    },
    destroy(resource) {
      const { driver, name } = target(resource);

      return driver.destroy(name);
    },
    inspect(resource) {
      const { driver, name } = target(resource);

      return driver.inspect(name);
    },
  };
}
