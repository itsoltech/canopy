import { poolJobId, validDockerNetwork } from "@canopy/process-governor/docker-pool";
import { Option, Schema } from "effect";
import { InvalidError } from "../../../errors.ts";
import type { ManagedAccess, PoolDriver, PoolNetwork, PoolTemplate } from "../../driver.ts";
import { PoolNetworkError } from "../../network-error.ts";
import { httpsOrigin } from "../../templates.ts";
import { runProxmox } from "./proxmox-ssh.ts";

const decodeStatus = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ state: Schema.Literals(["running", "stopped", "missing", "pending"]) })),
  { onExcessProperty: "error" },
);

type Action = "probe" | "inspect" | "create" | "enroll" | "start" | "stop" | "destroy";

const timeouts: Partial<Record<Action, number>> = { probe: 30_000, inspect: 15_000 };
const validOrigin = Schema.is(httpsOrigin);

function route(template: PoolTemplate, network?: PoolNetwork) {
  if (!template.tailscale && !network) return;

  if (!template.tailscale || !network || !validDockerNetwork(network) || network.fingerprint !== template.fingerprint)
    throw new PoolNetworkError("Canopy couldn’t verify the Proxmox worker’s connection. Check the Tailscale settings.");

  const { gatewayUrl, fingerprint, key } = network;

  return { gatewayUrl, fingerprint, key };
}

// The forced command maps this UUID to the VM and checks the pool, template and VM name
// before each change. Keep the same UUID for cleanup even when create lost its response.
export function proxmox(template: PoolTemplate, access: ManagedAccess, signal?: AbortSignal): PoolDriver {
  const { id, image, size, cpus, memoryMb, ttlMinutes, fingerprint } = template;

  async function invoke(action: Action, resource: string, network?: PoolNetwork, token?: string) {
    const tailscale = action === "enroll" || action === "start" ? route(template, network) : undefined;
    const gatewayUrl = tailscale ? "https://127.0.0.1:9443" : template.gatewayUrl;

    if (action === "enroll" && (!token || !/^[!-~]+$/.test(token) || !validOrigin(gatewayUrl)))
      throw new Error("Invalid Proxmox enrollment request.");

    // Send only protocol fields. SSH credentials and local commands never go to the node.
    const input = {
      version: template.tailscale ? 2 : 1,
      action,
      poolId: id,
      resource: poolJobId(resource),
      image,
      size,
      cpus,
      memoryMb,
      ttlMinutes,
      tailscale,
      ...(action === "enroll" && { gatewayUrl, fingerprint, token }),
    };

    const output = await runProxmox(access, JSON.stringify(input) + "\n", timeouts[action] ?? 180_000, signal);

    if (action !== "inspect" && output) throw new Error("Unexpected Proxmox output.");

    return output;
  }

  return {
    withSignal: (next) => proxmox(template, access, next),
    async probe() {
      try {
        await invoke("probe", crypto.randomUUID());
      } catch {
        throw new InvalidError(
          "Canopy couldn’t verify the Proxmox template. Check the SSH keys, pool ID and template ID.",
        );
      }

      return "Canopy reached Proxmox and verified the VM template.";
    },
    async create(resource) {
      await invoke("create", resource);

      return resource;
    },
    async inspect(resource) {
      const status = Option.getOrUndefined(decodeStatus(await invoke("inspect", resource)));

      if (!status) throw new Error("Proxmox returned an invalid VM state.");

      return status.state;
    },
    async enroll(resource, token, network) {
      await invoke("enroll", resource, network, token);
    },
    async start(resource, network) {
      await invoke("start", resource, network);
    },
    async stop(resource) {
      await invoke("stop", resource);
    },
    async destroy(resource) {
      await invoke("destroy", resource);
    },
  };
}
