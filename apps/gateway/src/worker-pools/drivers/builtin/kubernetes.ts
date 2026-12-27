import { validDockerNetwork } from "@canopy/process-governor/docker-pool";
import { InvalidError } from "../../../errors.ts";
import type { ManagedAccess, PoolDriver, PoolNetwork, PoolTemplate } from "../../driver.ts";
import { enrollmentArgs, worker, workerConfig } from "../enrollment.ts";
import { kubernetesApi, type Resource } from "./kubernetes-api.ts";
import { claimSpec, connected, enrolled, podSpec, verifyPod } from "./kubernetes-pod.ts";

type Cluster = ReturnType<typeof kubernetesApi>;

function stopped(pod: Resource) {
  return pod.status?.phase === "Failed" || pod.status?.phase === "Succeeded";
}

function ready(pod: Resource) {
  if (pod.metadata.deletionTimestamp || stopped(pod)) throw new Error("Kubernetes Pod stopped.");

  return (
    pod.status?.phase === "Running" &&
    !!pod.status.conditions?.some(({ type, status }) => type === "Ready" && status === "True")
  );
}

async function inspect(api: Cluster): ReturnType<PoolDriver["inspect"]> {
  const volume = await api.get("PersistentVolumeClaim");
  const pod = await api.get("Pod");

  if (!volume) {
    if (pod) throw new Error("Kubernetes worker volume missing.");

    return "missing";
  }

  if (volume.metadata.deletionTimestamp || pod?.metadata.deletionTimestamp) return "pending";

  if (!pod || stopped(pod)) return "stopped";

  return pod.status?.phase === "Running" ? "running" : "pending";
}

async function launch(api: Cluster, template: PoolTemplate, provision: boolean) {
  const spec = podSpec(template, api.name);
  let volume = await api.get("PersistentVolumeClaim");
  let pod = await api.get("Pod");

  if (!volume) {
    if (!provision || pod) throw new Error("Cannot resume without the original disk.");
    volume = await api.create("PersistentVolumeClaim", claimSpec);
  }

  if (!volume || volume.metadata.deletionTimestamp) throw new Error("Kubernetes volume unavailable.");

  if (pod && (stopped(pod) || pod.metadata.deletionTimestamp)) {
    await api.remove(pod);
    pod = undefined;
  }

  pod ??= await api.create("Pod", spec);

  if (!pod) throw new Error("Kubernetes worker unavailable.");
  verifyPod(pod.spec, spec);

  if (!ready(pod)) await api.wait(pod, ready);

  return running(api, template, { pod: pod.metadata.uid, volume: volume.metadata.uid });
}

async function running(api: Cluster, template: PoolTemplate, original?: { pod: string; volume: string }) {
  const volume = await api.get("PersistentVolumeClaim");
  const pod = await api.get("Pod");

  if (
    !volume ||
    volume.metadata.deletionTimestamp ||
    !pod ||
    !ready(pod) ||
    (original && (original.pod !== pod.metadata.uid || original.volume !== volume.metadata.uid))
  )
    throw new Error("Kubernetes worker unavailable.");
  verifyPod(pod.spec, podSpec(template, api.name));

  return { pod: pod.metadata.uid, volume: volume.metadata.uid };
}

async function connect(api: Cluster, template: PoolTemplate, network?: PoolNetwork, token?: string) {
  if (
    network
      ? !template.tailscale || !validDockerNetwork(network) || network.fingerprint !== template.fingerprint
      : template.tailscale
  )
    throw new Error("Invalid Kubernetes worker connection.");

  if (token !== undefined && !/^[!-~]{1,4096}$/.test(token)) throw new Error("Invalid enrollment token.");
  const resume = token === undefined;
  const original = resume ? await launch(api, template, false) : await running(api, template);

  const verify = async () => {
    await running(api, template, original);
  };

  if (network) {
    const { key, gatewayUrl, fingerprint } = network;
    const check = resume ? `test -f ${enrolled} && test -s ${workerConfig} && ` : "";
    const command = ["/bin/sh", "-ec", `${check}${worker} pool-network && touch ${connected}`];
    await api.exec(command, JSON.stringify({ key, gatewayUrl, fingerprint }), verify, 65);
  }

  if (token !== undefined) {
    const args = enrollmentArgs(
      network ? { gatewayUrl: "https://127.0.0.1:9443", fingerprint: template.fingerprint } : template,
    );

    if (network) {
      args.push("--fixed-route");
      await verify();
    }

    const command = ["/bin/sh", "-ec", `"$@" && touch ${enrolled}`, "enroll", ...args];
    await api.exec(command, token, verify, 45);
  }
}

async function stop(api: Cluster) {
  const pod = await api.get("Pod");

  if (pod) await api.remove(pod);
}

export function kubernetes(template: PoolTemplate, access: ManagedAccess, signal?: AbortSignal): PoolDriver {
  async function run<T>(id: string, operation: (api: Cluster) => Promise<T>, seconds = 180) {
    const controller = new AbortController();
    const signals = [controller.signal, AbortSignal.timeout(seconds * 1000)];

    if (signal) signals.push(signal);
    const deadline = AbortSignal.any(signals);

    try {
      return await operation(kubernetesApi(access, template.id, id, deadline));
    } catch {
      // Exec can disconnect during the final Pod/PVC check. Cancel any outstanding request.
      controller.abort();
      // Transport, TLS and schema errors can contain credentials and response bodies.
      throw new Error("The Kubernetes operation failed.");
    }
  }

  return {
    withSignal: (signal) => kubernetes(template, access, signal),
    async probe() {
      try {
        await run(
          crypto.randomUUID(),
          async (api) => {
            const spec = podSpec(template, api.name);
            await api.create("PersistentVolumeClaim", claimSpec, true);
            await api.create("Pod", spec, true);
          },
          30,
        );
      } catch {
        throw new InvalidError(
          "Canopy couldn’t check Kubernetes. Check the API address, CA certificate, token and namespace permissions.",
        );
      }

      return "Kubernetes accepted a dry run for the Pod and volume claim.";
    },
    async create(id) {
      await run(id, (api) => launch(api, template, true));

      return id;
    },
    inspect: (id) => run(id, inspect, 15),
    enroll: (id, token, network) => run(id, (api) => connect(api, template, network, token)),
    start: (id, network) => run(id, (api) => connect(api, template, network)),
    stop: (id) => run(id, stop),
    destroy: (id) =>
      run(id, async (api) => {
        await stop(api);
        const volume = await api.get("PersistentVolumeClaim");

        if (volume) await api.remove(volume);
      }),
  };
}
