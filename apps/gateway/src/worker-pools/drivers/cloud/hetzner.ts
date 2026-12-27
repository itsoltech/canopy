import { Schema } from "effect";
import { publicIpv4 } from "../../../network/public-ipv4.ts";
import { LaunchRejected } from "../../driver.ts";
import {
  type Api,
  hetznerApi,
  meta,
  only,
  operation,
  operations,
  references,
  Refused,
  type Send,
} from "./hetzner-api.ts";
import { asset, firewall, image, ingress, ipv4, machine, Resources, rules } from "./hetzner-resources.ts";
import type { CloudLaunch, CloudOptions, CloudProvider } from "./provider.ts";

const sizes = Schema.Struct({
  meta,
  server_types: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      cores: Schema.Int,
      memory: Schema.Finite,
      architecture: Schema.String,
      locations: Schema.Array(Schema.Struct({ name: Schema.String, available: Schema.Boolean })),
    }),
  ),
});

const images = Schema.Struct({
  meta,
  images: Schema.Array(
    Schema.Struct({ ...image.fields, status: Schema.Literal("available"), deprecation: Schema.Null }),
  ),
});

const creation = Schema.Struct({
  server: asset,
  ...operation.fields,
  next_actions: operations.fields.actions,
  root_password: Schema.Null,
});

async function plan(api: Api) {
  const size = only((await api.request("server_types?name=" + api.size, sizes)).server_types);

  if (
    size.name !== api.size ||
    size.cores !== api.template.cpus ||
    size.memory * 1024 !== api.template.memoryMb ||
    size.architecture !== "x86" ||
    !size.locations.some((l) => l.name === api.location && l.available)
  )
    throw new Error("Check the Hetzner location, server type, CPU count and memory.");

  const result = await api.request("images?name=ubuntu-24.04&type=system&architecture=x86", images);
  const ubuntu = only(result.images);

  if (ubuntu.name !== "ubuntu-24.04" || ubuntu.type !== "system" || ubuntu.architecture !== "x86")
    throw new Error("Hetzner couldn’t confirm the Ubuntu 24.04 x86 image.");

  return String(ubuntu.id);
}

async function provision(resources: Resources, launch: CloudLaunch) {
  const { api, identity } = resources;

  if (
    !publicIpv4(launch.sourceIp) ||
    !launch.publicKey.trim() ||
    !launch.userData.startsWith("#!") ||
    Buffer.byteLength(launch.userData) > 32768
  )
    throw new LaunchRejected();
  let imageId: string;

  try {
    imageId = await plan(api);
  } catch {
    throw new LaunchRejected();
  }

  const created = await api
    .request("firewalls", Schema.Struct({ firewall, ...operations.fields }), "POST", {
      ...identity,
      rules: rules(launch.sourceIp),
    })
    .catch((cause: unknown) => {
      if (cause instanceof Refused) throw new LaunchRejected();
      throw cause;
    });

  const fw = resources.owned(created.firewall);

  for (const action of created.actions) await api.wait(action);

  if (ingress(fw) !== launch.sourceIp + "/32") throw new Error("Unexpected Hetzner SSH source.");

  const key = await api.request("ssh_keys", Schema.Struct({ ssh_key: asset }), "POST", {
    ...identity,
    public_key: launch.publicKey,
  });

  resources.owned(key.ssh_key);

  // The firewall survives server deletion. Record intent before each billable request so
  // a restart can distinguish interrupted setup, lost replies and asynchronous rejection.
  await resources.mark(fw, "ip");

  const ip = await api.request("primary_ips", Schema.Struct({ primary_ip: ipv4 }), "POST", {
    ...identity,
    location: api.location,
    type: "ipv4",
    auto_delete: true,
  });

  const address = resources.owned(ip.primary_ip);

  if (!address.auto_delete || address.assignee_id !== null || !publicIpv4(address.ip))
    throw new Error("Unexpected Hetzner primary IP.");

  await resources.mark(fw, "launch", { ip: address.id });

  const { server, action, next_actions } = await api.request("servers", creation, "POST", {
    ...identity,
    location: api.location,
    server_type: api.size,
    image: imageId,
    start_after_create: true,
    ssh_keys: [key.ssh_key.id],
    user_data: launch.userData,
    firewalls: [{ firewall: fw.id }],
    public_net: { enable_ipv4: true, enable_ipv6: false, ipv4: address.id },
  });

  resources.owned(server);
  const serverId = String(server.id);

  if (!references(action, serverId)) throw new Error("Could not verify the Hetzner create action.");
  await resources.mark(fw, "created", { server: serverId, action: action.id, ip: address.id });
  await api.wait(action);

  for (const next of next_actions) await api.wait(next);
  const vm = await resources.server(serverId);

  if (!vm || vm.public_net.ipv4?.ip !== address.ip || vm.image?.id !== Number(imageId))
    throw new Error("Could not verify the newly created Hetzner server.");

  return serverId;
}

// Only the primary create_server action can prove that an unseen server was never allocated.
// A failed follow-up power-on can still leave a billable server behind.
async function absent(resources: Resources, fw: typeof firewall.Type | undefined) {
  const labels = fw?.labels;
  const expected = labels?.["canopy-server"];
  const phase = labels?.["canopy-phase"];

  if (resources.job.server && expected && resources.job.server !== expected)
    throw new Error("The Hetzner allocation has changed.");

  if (fw?.applied_to.length) return false;

  if (resources.job.server || !phase || phase === "rejected" || phase === "deleting") return true;

  if (phase === "ip") return Boolean(await resources.ip());

  const actionId = labels?.["canopy-action"];

  if (phase !== "created" || !expected || !actionId || !/^[1-9]\d*$/.test(actionId)) return false;
  const { action } = await resources.api.request("actions/" + actionId, operation);

  return (
    String(action.id) === actionId &&
    references(action, expected) &&
    action.status === "error" &&
    !(await resources.server(expected))
  );
}

async function destroy(resources: Resources) {
  const { api, job } = resources;
  const fw = await resources.firewall();
  const expected = fw?.labels["canopy-server"];
  const vm = await resources.server(job.server ?? expected);
  const key = await resources.key();
  const expectedIp = fw?.labels["canopy-ip"];
  let ip = await resources.ip(expectedIp);

  if (vm) {
    const server = String(vm.id);
    const net = vm.public_net;

    if (
      (expected && expected !== server) ||
      vm.locked ||
      !["running", "off"].includes(vm.status) ||
      net.ipv6 ||
      (net.ipv4 && (ip?.ip !== net.ipv4.ip || (net.ipv4.id && ip.id !== net.ipv4.id) || ip.assignee_id !== vm.id))
    )
      throw new Error("Cannot safely delete the Hetzner server yet.");

    if (fw) await resources.mark(fw, "deleting", { server, ...(ip && { ip: ip.id }) });
    const { action } = await api.request("servers/" + server, operation, "DELETE");
    await api.wait(action);

    if (await resources.server(server)) throw new Error("Hetzner is still deleting the server.");
    ip = await resources.ip(expectedIp);
  } else {
    if (((job.server || expected) && (await resources.byName())) || !(await absent(resources, fw)))
      throw new Error("The Hetzner allocation is still uncertain.");

    if (fw && !job.server) await resources.mark(fw, "deleting", ip ? { ip: ip.id } : {});
  }

  if (ip) {
    if (ip.assignee_id !== null) throw new Error("The Hetzner primary IP is still assigned.");
    await api.request("primary_ips/" + ip.id, Schema.Null, "DELETE");

    if (await resources.ip(String(ip.id))) throw new Error("Hetzner is still deleting the primary IP.");
  }

  if (key) await api.request("ssh_keys/" + key.id, Schema.Null, "DELETE");
  const remaining = await resources.firewall();

  if (remaining) {
    if (remaining.id !== fw?.id || remaining.applied_to.length)
      throw new Error("The Hetzner firewall is still in use.");
    await api.request("firewalls/" + remaining.id, Schema.Null, "DELETE");
  }

  if ((await resources.byName()) || (await resources.ip()) || (await resources.key()) || (await resources.firewall()))
    throw new Error("Hetzner hasn’t confirmed deletion of all resources.");
}

async function power(resources: Resources, start: boolean) {
  const vm = await resources.server();

  if (!vm) throw new Error("Hetzner server missing.");

  if (vm.status === (start ? "starting" : "stopping")) return;
  const state = machine(resources.api, vm).state;

  if (state === "pending") throw new Error("Hetzner is still changing the server.");

  if (start === (state === "running")) return;

  if (start) await resources.attached(vm);
  const command = start ? "poweron" : "shutdown";
  const { action } = await resources.api.request("servers/" + vm.id + "/actions/" + command, operation, "POST");
  // Shutdown only acknowledges the ACPI request. The driver waits for inspect to report off.
  await resources.api.wait(action);
}

export function hetzner(options: CloudOptions, send: Send = fetch): CloudProvider {
  const api = hetznerApi(options, send);

  return {
    scope: () => Promise.resolve(api.scope),
    async probe() {
      await plan(api);
    },
    async create(job, launch) {
      const resources = new Resources(api, job);

      if (job.server) throw new Error("The Hetzner server is already allocated.");

      try {
        return await provision(resources, launch);
      } catch (error) {
        if (error instanceof Refused) {
          const fw = await resources.firewall();

          if (fw) await resources.mark(fw, "rejected");
        }

        throw error;
      }
    },
    async inspect(job) {
      const resources = new Resources(api, job);
      const vm = await resources.server();

      // Before the ID is durable, the driver only needs to pin it for cleanup. A
      // deleted image or a changed guest configuration must not block removal.
      if (vm && !job.server) return { server: String(vm.id), state: "pending" };

      if (vm) return machine(api, vm);

      if (await absent(resources, await resources.firewall())) return undefined;

      return { server: "", state: "pending" };
    },
    allow: async (job, sourceIp) => new Resources(api, job).allow(sourceIp),
    start: async (job) => power(new Resources(api, job), true),
    stop: async (job) => power(new Resources(api, job), false),
    destroy: async (job) => destroy(new Resources(api, job)),
  };
}
