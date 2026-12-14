import type { DockerPoolOperation } from "@canopy/contracts";
import {
  dockerDriver,
  DockerNetworkError,
  DockerProbeError,
  poolJobId,
  validDockerNetwork,
  type DockerSpec,
} from "@canopy/process-governor/docker-pool";
import { Schema } from "effect";
import type { GatewayLink } from "../gateway-link/index.ts";
import type { HostState } from "./host-state.ts";
import { CommandError, type CommandOutput } from "./host-types.ts";

const integer = (minimum: number, maximum: number) => Schema.Int.check(Schema.isBetween({ minimum, maximum }));

const isAction = Schema.is(
  Schema.Literals(["probe", "identity", "create", "enroll", "setup", "start", "stop", "destroy", "inspect"]),
);

// The gateway sends the normalized pool template. Keep the same limits on this side of WorkerLink.
const isSpec = Schema.is(
  Schema.Struct({
    image: Schema.String.check(
      Schema.isMaxLength(512),
      Schema.isPattern(/^[a-z\d][a-z\d._:/-]*(?:@sha256:[a-f\d]{64})?$/i),
    ),
    cpus: integer(1, 256),
    memoryMb: integer(256, 1_048_576),
    ttlMinutes: integer(5, 1440),
  }),
);

const isConnection = Schema.is(
  Schema.Struct({
    gatewayUrl: Schema.String.check(
      Schema.isMaxLength(2048),
      Schema.makeFilter((value) => {
        const url = URL.parse(value);

        return url?.protocol === "https:" && url.port !== "0" && url.origin === value;
      }),
    ),
    fingerprint: Schema.String.check(Schema.isPattern(/^(?:[a-f\d]{64})?$/i)),
  }),
);

function validResource({ action, resource }: DockerPoolOperation) {
  if (action === "probe" || action === "identity") return resource === "";

  const prefix = "canopy-pool-";
  const named = resource.startsWith(prefix);

  if (named && action === "create") return false;

  // The gateway can recover a lost create response before it has recorded a container name.
  if (!named && action !== "create" && action !== "inspect" && action !== "destroy") return false;

  try {
    poolJobId(named ? resource.slice(prefix.length) : resource);

    return true;
  } catch {
    return false;
  }
}

export async function dockerPoolCommand(
  state: HostState,
  link: GatewayLink | undefined,
  operation: DockerPoolOperation,
): Promise<CommandOutput> {
  if (!link || link !== state.link || state.shuttingDown || state.closing)
    throw new CommandError("DOCKER_POOL_DISCONNECTED", "Reconnect the Docker host and try again.", false);

  const { action, resource, token, expectedEngine, tailscale, tailscaleKey } = operation;
  const { image, cpus, memoryMb, ttlMinutes, gatewayUrl, fingerprint } = operation;

  const spec: DockerSpec = { image, cpus, memoryMb, ttlMinutes, gatewayUrl, fingerprint, tailscale };

  const network =
    tailscale && (action === "enroll" || action === "start")
      ? { key: tailscaleKey, gatewayUrl, fingerprint }
      : undefined;

  if (
    !isAction(action) ||
    !isSpec(spec) ||
    !validResource(operation) ||
    (expectedEngine && !/^[a-f\d]{64}$/.test(expectedEngine)) ||
    (network ? !expectedEngine || !validDockerNetwork(network) : tailscaleKey !== "" || !isConnection(spec)) ||
    (action === "enroll" ? !/^canopy_enroll_[A-Za-z0-9_-]{43}$/.test(token) : token !== "")
  )
    throw new CommandError("DOCKER_POOL_INVALID", "Check the Docker pool settings and operation.", false);

  try {
    // The shared driver enforces the engine and job identity and bounds each CLI invocation.
    const driver = dockerDriver(spec, state.options.dockerRun, expectedEngine || undefined);
    let value = "";

    switch (action) {
      case "probe":
      case "identity":
        value = await driver[action]();
        break;
      case "create":
      case "inspect":
        value = await driver[action](resource);
        break;
      case "enroll":
        await driver.enroll(resource, token, network);
        break;
      case "start":
        await driver.start(resource, network);
        break;
      case "setup":
      case "stop":
      case "destroy":
        await driver[action](resource);
        break;
    }

    return { dockerPool: { value } };
  } catch (error) {
    // Only relay fixed messages. Never forward process errors or container output.
    if (error instanceof DockerNetworkError) throw new CommandError("DOCKER_POOL_NETWORK_FAILED", error.message, false);

    if (error instanceof DockerProbeError) throw new CommandError("DOCKER_POOL_PROBE_FAILED", error.message, false);

    throw new CommandError("DOCKER_POOL_FAILED", "Check Docker access, the engine and the local pool image.", false);
  }
}
