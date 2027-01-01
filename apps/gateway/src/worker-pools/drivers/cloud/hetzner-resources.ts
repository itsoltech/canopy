import { Schema } from "effect";
import { publicIpv4 } from "../../../network/public-ipv4.ts";
import { type Api, id, meta, Missing, only, operations } from "./hetzner-api.ts";
import type { CloudJob, CloudMachine } from "./provider.ts";

export const asset = Schema.Struct({ id, name: Schema.String, labels: Schema.Record(Schema.String, Schema.String) });
const named = Schema.Struct({ name: Schema.String });

export const ipv4 = Schema.Struct({
  ...asset.fields,
  type: Schema.Literal("ipv4"),
  auto_delete: Schema.Boolean,
  assignee_id: Schema.NullOr(id),
  ip: Schema.String,
});

export const firewall = Schema.Struct({
  ...asset.fields,
  rules: Schema.Array(
    Schema.Struct({
      direction: Schema.String,
      protocol: Schema.String,
      port: Schema.NullOr(Schema.String),
      source_ips: Schema.Array(Schema.String),
    }),
  ),
  applied_to: Schema.Array(
    Schema.Struct({ type: Schema.String, server: Schema.optional(Schema.NullOr(Schema.Struct({ id }))) }),
  ),
});

export const image = Schema.Struct({
  id,
  name: Schema.NullOr(Schema.String),
  architecture: Schema.String,
  type: Schema.String,
});

const server = Schema.Struct({
  ...asset.fields,
  status: Schema.String,
  locked: Schema.Boolean,
  location: named,
  server_type: named,
  image: Schema.NullOr(image),
  iso: Schema.NullOr(Schema.Struct({ id })),
  rescue_enabled: Schema.Boolean,
  backup_window: Schema.NullOr(Schema.String),
  volumes: Schema.optional(Schema.Array(id)),
  private_net: Schema.Array(Schema.Struct({ network: id })),
  public_net: Schema.Struct({
    ipv4: Schema.NullOr(Schema.Struct({ id: Schema.optional(id), ip: Schema.String, blocked: Schema.Boolean })),
    ipv6: Schema.NullOr(Schema.Struct({ ip: Schema.String })),
    floating_ips: Schema.Array(id),
    firewalls: Schema.optional(Schema.Array(Schema.Struct({ id, status: Schema.String }))),
  }),
});

type Server = typeof server.Type;

type Firewall = typeof firewall.Type;

type Asset = typeof asset.Type;

export function rules(sourceIp: string) {
  if (!publicIpv4(sourceIp)) throw new Error("Hetzner needs a public IPv4 address for SSH.");

  return [{ direction: "in", protocol: "tcp", port: "22", source_ips: [sourceIp + "/32"] }];
}

export function ingress(fw: Firewall, serverId?: number) {
  const rule = only(fw.rules);
  const target = serverId && only(fw.applied_to);

  if (
    (target ? target.type !== "server" || target.server?.id !== serverId : fw.applied_to.length !== 0) ||
    rule.direction !== "in" ||
    rule.protocol !== "tcp" ||
    rule.port !== "22" ||
    rule.source_ips.length !== 1
  )
    throw new Error("Unexpected Hetzner firewall configuration.");

  const cidr = only(rule.source_ips);

  if (!cidr.endsWith("/32") || !publicIpv4(cidr.slice(0, -3))) throw new Error("Unexpected Hetzner SSH source.");

  return cidr;
}

export class Resources {
  readonly identity;

  constructor(
    readonly api: Api,
    readonly job: CloudJob,
  ) {
    this.identity = api.identity(job);
  }

  owned<T extends Asset>(resource: T, expected?: string) {
    if (
      resource.name !== this.identity.name ||
      (expected && String(resource.id) !== expected) ||
      Object.entries(this.identity.labels).some(([key, value]) => resource.labels[key] !== value)
    )
      throw new Error("Canopy couldn’t verify ownership of the Hetzner resource.");

    return resource;
  }

  private match<T extends Asset>(items: readonly T[]) {
    return items.length ? this.owned(only(items)) : undefined;
  }

  async byName() {
    const result = await this.api.request(
      "servers?name=" + this.identity.name,
      Schema.Struct({ servers: Schema.Array(server), meta }),
    );

    return this.match(result.servers);
  }

  async server(expected = this.job.server) {
    if (!expected) return this.byName();

    if (!/^[1-9]\d*$/.test(expected)) throw new Error("Invalid Hetzner server ID.");

    try {
      const result = await this.api.request("servers/" + expected, Schema.Struct({ server }));

      return this.owned(result.server, expected);
    } catch (error) {
      if (error instanceof Missing) return undefined;
      throw error;
    }
  }

  async firewall() {
    const result = await this.api.request(
      "firewalls?name=" + this.identity.name,
      Schema.Struct({ firewalls: Schema.Array(firewall), meta }),
    );

    return this.match(result.firewalls);
  }

  async key() {
    const result = await this.api.request(
      "ssh_keys?name=" + this.identity.name,
      Schema.Struct({ ssh_keys: Schema.Array(asset), meta }),
    );

    return this.match(result.ssh_keys);
  }

  async ip(expected?: string) {
    if (expected) {
      if (!/^[1-9]\d*$/.test(expected)) throw new Error("Invalid Hetzner primary IP ID.");

      try {
        const result = await this.api.request("primary_ips/" + expected, Schema.Struct({ primary_ip: ipv4 }));

        return this.owned(result.primary_ip, expected);
      } catch (error) {
        if (error instanceof Missing) return undefined;
        throw error;
      }
    }

    const result = await this.api.request(
      "primary_ips?name=" + this.identity.name,
      Schema.Struct({ primary_ips: Schema.Array(ipv4), meta }),
    );

    return this.match(result.primary_ips);
  }

  async mark(
    fw: Firewall,
    phase: "ip" | "launch" | "created" | "rejected" | "deleting",
    ids: { server?: string; action?: number; ip?: number } = {},
  ) {
    const labels = {
      ...fw.labels,
      "canopy-phase": phase,
      ...(ids.server && { "canopy-server": ids.server }),
      ...(ids.action && { "canopy-action": String(ids.action) }),
      ...(ids.ip && { "canopy-ip": String(ids.ip) }),
    };

    const updated = await this.api.request("firewalls/" + fw.id, Schema.Struct({ firewall }), "PUT", { labels });

    this.owned(updated.firewall, String(fw.id));

    if (Object.entries(labels).some(([key, value]) => updated.firewall.labels[key] !== value))
      throw new Error("Could not confirm the Hetzner launch state.");
  }

  async attached(vm: Server) {
    const attachment = only(vm.public_net.firewalls ?? []);
    const result = await this.api.request("firewalls/" + attachment.id, Schema.Struct({ firewall }));
    const fw = this.owned(result.firewall, String(attachment.id));
    const source = ingress(fw, vm.id);

    if (attachment.status !== "applied") throw new Error("Hetzner is still applying the firewall.");

    return { fw, source };
  }

  async allow(sourceIp: string) {
    const vm = await this.server();
    const desired = rules(sourceIp);

    if (!vm || machine(this.api, vm).state !== "running") throw new Error("The Hetzner server is not ready.");
    const { fw, source } = await this.attached(vm);

    if (source === sourceIp + "/32") return;

    const updated = await this.api.request("firewalls/" + fw.id + "/actions/set_rules", operations, "POST", {
      rules: desired,
    });

    for (const action of updated.actions) await this.api.wait(action);

    if ((await this.attached(vm)).source !== sourceIp + "/32")
      throw new Error("Could not verify the Hetzner SSH rule.");
  }
}

export function machine(api: Api, vm: Server): CloudMachine {
  const server = String(vm.id);
  const net = vm.public_net;

  if (vm.locked || !["off", "running"].includes(vm.status) || net.firewalls?.some((fw) => fw.status === "pending"))
    return { server, state: "pending" };

  if (
    vm.location.name !== api.location ||
    vm.server_type.name !== api.size ||
    vm.image?.name !== "ubuntu-24.04" ||
    vm.image.type !== "system" ||
    vm.image.architecture !== "x86" ||
    vm.rescue_enabled ||
    vm.iso ||
    vm.backup_window !== null ||
    vm.volumes?.length ||
    vm.private_net.length ||
    net.ipv6 ||
    net.floating_ips.length ||
    !net.ipv4 ||
    net.ipv4.blocked ||
    !publicIpv4(net.ipv4.ip) ||
    only(net.firewalls ?? []).status !== "applied"
  )
    throw new Error("The Hetzner server no longer matches the worker pool.");

  return { server, state: vm.status === "off" ? "stopped" : "running", address: net.ipv4.ip };
}
