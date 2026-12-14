import { DOCKER_POOL_CAPABILITY, DOCKER_POOL_TAILSCALE_CAPABILITY } from "@canopy/domain/release/protocol";
import {
  DockerNetworkError,
  dockerProbeMessage,
  dockerProbeSuccess,
  type dockerDriver,
  type DockerSpec,
} from "@canopy/process-governor/docker-pool";
import { coreWorkerQuery } from "../../core/core-mentions.ts";
import { InvalidError, WorkerQueryError } from "../../errors.ts";
import { validateDockerHost } from "../docker-host.ts";
import type { ManagedAccess, PoolNetwork } from "../driver.ts";
import { PoolNetworkError } from "../network-error.ts";
import type { PoolStore } from "../store.ts";

type Driver = ReturnType<typeof dockerDriver>;

const deadlines: Partial<Record<keyof Driver, number>> = {
  probe: 33000,
  setup: 255000,
  create: 245000,
  identity: 15000,
};

const invalid = () =>
  new InvalidError("The Docker host didn’t confirm the operation. Check the worker and Docker, then try again.");

export function workerDocker(
  store: PoolStore,
  access: ManagedAccess,
  spec: DockerSpec,
  expectedEngine: string,
  signal?: AbortSignal,
): Driver {
  const { image, cpus, memoryMb, ttlMinutes, tailscale = false } = spec;
  const id = access.settings["workerId"]!;
  const requiredCapability = tailscale ? DOCKER_POOL_TAILSCALE_CAPABILITY : DOCKER_POOL_CAPABILITY;

  async function send(action: keyof Driver, resource = "", token = "", network?: PoolNetwork) {
    await validateDockerHost(store, access, true);

    if (tailscale && !store.core.link.connections.get(id)?.hello.capabilities.includes(requiredCapability))
      throw new PoolNetworkError(
        "This Docker host worker doesn’t support Tailscale pools. Update the worker and retry.",
      );

    const timeout = (deadlines[action] ?? 150000) + (network ? 60_000 : 0);
    const { gatewayUrl, fingerprint } = network ?? spec;

    try {
      const result = await coreWorkerQuery(
        store.core,
        id,
        {
          case: "dockerPool",
          value: {
            action,
            image,
            cpus,
            memoryMb,
            ttlMinutes,
            gatewayUrl,
            fingerprint,
            resource,
            token,
            expectedEngine,
            tailscale,
            tailscaleKey: network?.key ?? "",
          },
        },
        timeout,
        { requiredCapability, signal },
      );

      if (!result.dockerPool) throw invalid();

      return result.dockerPool.value;
    } catch (error) {
      if (error instanceof WorkerQueryError && error.code === "DOCKER_POOL_NETWORK_FAILED")
        throw new DockerNetworkError();

      if (error instanceof WorkerQueryError && error.code === "DOCKER_POOL_PROBE_FAILED")
        throw new InvalidError(dockerProbeMessage(error.message));
      throw invalid();
    }
  }

  async function execute(action: keyof Driver, resource: string, token = "", network?: PoolNetwork) {
    if ((await send(action, resource, token, network)) !== "") throw invalid();
  }

  return {
    async probe() {
      if ((await send("probe")) !== dockerProbeSuccess) throw invalid();

      return dockerProbeSuccess;
    },
    identity: () => send("identity"),
    create: (id) => send("create", id),
    enroll: (resource, token, network) => execute("enroll", resource, token, network),
    setup: (resource) => execute("setup", resource),
    start: (resource, network) => execute("start", resource, "", network),
    stop: (resource) => execute("stop", resource),
    destroy: (resource) => execute("destroy", resource),
    async inspect(resource) {
      const state = await send("inspect", resource);

      if (state === "running" || state === "stopped" || state === "missing" || state === "pending") return state;
      throw invalid();
    },
  };
}
