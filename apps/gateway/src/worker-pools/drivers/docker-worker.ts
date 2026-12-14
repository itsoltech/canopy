import { DOCKER_POOL_CAPABILITY } from "@canopy/domain/release/protocol";
import {
  dockerProbeMessage,
  dockerProbeSuccess,
  type dockerDriver,
  type DockerSpec,
} from "@canopy/process-governor/docker-pool";
import { coreWorkerQuery } from "../../core/core-mentions.ts";
import { InvalidError, WorkerQueryError } from "../../errors.ts";
import { validateDockerHost } from "../docker-host.ts";
import type { ManagedAccess } from "../driver.ts";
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
  const { image, cpus, memoryMb, ttlMinutes, gatewayUrl, fingerprint } = spec;
  const id = access.settings["workerId"]!;

  async function send(action: keyof Driver, resource = "", token = "") {
    await validateDockerHost(store, access, true);

    const timeout = deadlines[action] ?? 150000;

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
          },
        },
        timeout,
        { requiredCapability: DOCKER_POOL_CAPABILITY, signal },
      );

      if (!result.dockerPool) throw invalid();

      return result.dockerPool.value;
    } catch (error) {
      if (error instanceof WorkerQueryError && error.code === "DOCKER_POOL_PROBE_FAILED")
        throw new InvalidError(dockerProbeMessage(error.message));
      throw invalid();
    }
  }

  async function execute(action: keyof Driver, resource: string, token = "") {
    if ((await send(action, resource, token)) !== "") throw invalid();
  }

  return {
    async probe() {
      if ((await send("probe")) !== dockerProbeSuccess) throw invalid();

      return dockerProbeSuccess;
    },
    identity: () => send("identity"),
    create: (id) => send("create", id),
    enroll: (resource, token) => execute("enroll", resource, token),
    setup: (resource) => execute("setup", resource),
    start: (resource) => execute("start", resource),
    stop: (resource) => execute("stop", resource),
    destroy: (resource) => execute("destroy", resource),
    async inspect(resource) {
      const state = await send("inspect", resource);

      if (state === "running" || state === "stopped" || state === "missing" || state === "pending") return state;
      throw invalid();
    },
  };
}
