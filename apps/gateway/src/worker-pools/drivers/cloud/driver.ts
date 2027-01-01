import { CANOPY_VERSION } from "@canopy/domain/release/version";
import { InvalidError } from "../../../errors.ts";
import { publicIpv4 } from "../../../network/public-ipv4.ts";
import type { PoolDriver } from "../../driver.ts";
import { PoolNetworkError } from "../../network-error.ts";
import type { PoolStore } from "../../store.ts";
import { boatWorkerRelease } from "../boat-bootstrap-release.ts";
import { workerInstaller } from "../boat-bootstrap.ts";
import { userData, isolateWorker } from "./guest.ts";
import { allocations, type Allocation } from "./identity.ts";
import type { CloudJob, CloudOptions, CloudProvider } from "./provider.ts";
import { deadline, execute, openSsh } from "./ssh.ts";

// Do not pass SSH or TLS private keys to a provider, even as extra fields.
function job({ id, nonce, scope, server }: Allocation): CloudJob {
  return { id, nonce, ...(scope && { scope }), ...(server && { server }) };
}

async function outgoingIp(signal?: AbortSignal) {
  const response = await fetch("https://checkip.amazonaws.com/", {
    signal: deadline(signal, 6000),
    redirect: "error",
    credentials: "omit",
  });

  const reader = response.body?.getReader();

  if (!response.ok || !reader) throw new Error("Missing public address.");
  let text = "";

  try {
    while (text.length <= 32) {
      const part = await reader.read();

      if (part.done && publicIpv4(text.trim())) return text.trim();

      if (part.done || part.value.byteLength > 32) break;
      text += Buffer.from(part.value).toString();
    }
  } finally {
    await reader.cancel();
  }

  throw new Error("Cloud workers need a public IPv4 address.");
}

async function preflight(signal?: AbortSignal) {
  try {
    const [sourceIp, release] = await Promise.all([
      outgoingIp(signal),
      boatWorkerRelease(CANOPY_VERSION, process.env, signal),
    ]);

    return { sourceIp, release };
  } catch {
    throw new PoolNetworkError(
      "Canopy couldn’t verify the worker or find this gateway’s public IPv4 address. Check access to GitHub Releases and checkip.amazonaws.com.",
    );
  }
}

async function wait(signal: AbortSignal) {
  signal.throwIfAborted();
  await Bun.sleep(2000);
  signal.throwIfAborted();
}

async function connect(api: CloudProvider, value: Allocation, signal: AbortSignal, sourceIp?: string) {
  if (!value.server) throw new Error("Unconfirmed VM.");
  let allowed = "";

  while (!signal.aborted) {
    const vm = await api.inspect(job(value));

    if (vm?.server && vm.server !== value.server) throw new Error("The cloud worker changed.");

    if (vm?.state === "running" && vm.address) {
      if (allowed !== vm.address) {
        await api.allow(job(value), sourceIp ?? (await outgoingIp(signal)));
        allowed = vm.address;
      }

      try {
        return await openSsh(value, vm.address, deadline(signal, 12_000));
      } catch {
        // cloud-init may still be preparing the authorized key or restarting sshd.
      }
    }

    if (!signal.aborted) await Bun.sleep(2000);
  }

  throw new PoolNetworkError(
    "Canopy couldn’t reach the cloud worker. Check SSH access from this gateway’s public IPv4 address.",
  );
}

async function prepare(
  api: CloudProvider,
  value: Allocation,
  options: CloudOptions,
  checked: Awaited<ReturnType<typeof preflight>>,
) {
  const { template, signal } = options;
  const { provider, ttlMinutes } = template;

  if (provider !== "codex" && provider !== "claude") throw new Error("Missing agent profile.");
  const script = workerInstaller(provider, checked.release) + isolateWorker;
  signal?.throwIfAborted();

  const server = await api.create(job(value), {
    publicKey: value.publicKey,
    userData: userData(value, ttlMinutes),
    sourceIp: checked.sourceIp,
  });

  const { client, host } = await connect(api, { ...value, server }, deadline(signal, 180_000), checked.sourceIp);

  try {
    await execute(client, "prepare", script, deadline(signal, 300_000));

    return { ...value, server, host };
  } catch {
    throw new PoolNetworkError(
      "Canopy couldn’t prepare Ubuntu. Check access to GitHub Releases and the package registries from the VM.",
    );
  } finally {
    client.destroy();
  }
}

export function cloudDriver(
  store: PoolStore,
  options: CloudOptions,
  provider: (options: CloudOptions) => CloudProvider,
): PoolDriver {
  const { template, signal } = options;
  const api = provider(options);
  const records = () => allocations(store, template);
  const { tunnels } = store;
  let checked: Awaited<ReturnType<typeof preflight>> | undefined;

  async function attach(value: Allocation, token?: string) {
    if (!value.server || !value.host) throw new Error("Missing VM identity.");

    if (!token && tunnels.has(value.id)) return;
    const { client } = await connect(api, value, deadline(signal, token ? 90_000 : 60_000));

    try {
      await tunnels.attach(value, client, deadline(signal, 15_000));
      await execute(
        client,
        token ? "enroll" : "start",
        token ? value.fingerprint + "\n" + token + "\n" : "",
        deadline(signal, 45_000),
      );
    } catch (error) {
      client.destroy();
      await tunnels.close(value.id);
      throw error;
    }
  }

  return {
    withSignal: (next) => cloudDriver(store, { ...options, signal: next }, provider),
    async probe() {
      try {
        await Promise.all([api.probe(), preflight(signal)]);
      } catch (error) {
        if (error instanceof PoolNetworkError) throw error;
        throw new InvalidError(
          "Canopy couldn’t verify this cloud account. Check the credentials, region and machine size.",
        );
      }

      return "Canopy verified the cloud account, Ubuntu image and worker release. No machine was created.";
    },
    reservation: {
      initial: "vm-new",
      durable: true,
      pending: (resource) => records().pending(resource),
      async reserve(id) {
        checked = await preflight(signal);

        return records().reserve(id, api);
      },
      async resolve(resource) {
        const value = await records().open(resource);
        const vm = await api.inspect(job(value));

        if (vm?.server) return records().seal({ ...value, server: vm.server });

        return undefined;
      },
    },
    async create(id, resource) {
      if (!resource || !checked) throw new Error("Missing VM reservation.");
      const value = await records().open(resource);

      if (value.id !== id || value.server) throw new Error("Invalid VM reservation.");
      const launch = checked;
      checked = undefined;

      return records().seal(await prepare(api, value, options, launch));
    },
    async enroll(resource, token) {
      await attach(await records().open(resource), token);
    },
    async reconnect(resource) {
      await attach(await records().open(resource));
    },
    async start(resource) {
      const value = await records().open(resource);
      await api.start(job(value));
      await attach(value);
    },
    async stop(resource) {
      const value = await records().open(resource);
      await tunnels.close(value.id);
      const vm = await api.inspect(job(value));

      if (!vm) return api.destroy(job(value));

      if (vm.state === "stopped") return;
      await api.stop(job(value));
      const limit = deadline(signal, 120_000);

      while (true) {
        await wait(limit);
        const current = await api.inspect(job(value));

        if (!current) return api.destroy(job(value));

        if (current.state === "stopped") return;
      }
    },
    async inspect(resource) {
      const value = await records().open(resource);
      const vm = await api.inspect(job(value));

      if (vm) return vm.state;

      if (!value.server) return "pending";
      await tunnels.close(value.id);
      await api.destroy(job(value));

      return "missing";
    },
    async destroy(resource) {
      const value = await records().open(resource);
      await tunnels.close(value.id);
      await api.destroy(job(value));
    },
  };
}
