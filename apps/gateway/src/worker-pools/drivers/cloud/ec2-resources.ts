import { Schema } from "effect";
import { publicIpv4 } from "../../../network/public-ipv4.ts";
import { type Allocation, checkTags, filters, list, one, rows, tagSet } from "./ec2-api.ts";
import type { CloudMachine } from "./provider.ts";

export const instanceId = Schema.String.check(Schema.isPattern(/^i-[0-9a-f]{17}$/));
const volumeId = Schema.String.check(Schema.isPattern(/^vol-[0-9a-f]{17}$/));
const networkInterfaceId = Schema.String.check(Schema.isPattern(/^eni-[0-9a-f]{17}$/));

const devices = list(
  Schema.Struct({
    deviceName: Schema.String,
    ebs: Schema.Struct({ volumeId, deleteOnTermination: Schema.String }),
  }),
);

const interfaces = list(
  Schema.Struct({
    networkInterfaceId,
    attachment: Schema.Struct({ deleteOnTermination: Schema.String }),
    groupSet: list(Schema.Struct({ groupId: Schema.String })),
  }),
);

const instance = Schema.Struct({
  instanceId,
  clientToken: Schema.String,
  tagSet: Schema.optional(tagSet),
  instanceState: Schema.Struct({
    name: Schema.Literals(["pending", "running", "stopping", "stopped", "shutting-down", "terminated"]),
  }),
  instanceType: Schema.optional(Schema.String),
  ipAddress: Schema.optional(Schema.String),
  iamInstanceProfile: Schema.optional(Schema.Unknown),
  metadataOptions: Schema.optional(Schema.Struct({ httpTokens: Schema.String, httpEndpoint: Schema.String })),
  rootDeviceName: Schema.optional(Schema.String),
  blockDeviceMapping: Schema.optional(devices),
  networkInterfaceSet: Schema.optional(interfaces),
});

type Instance = typeof instance.Type;

const reservations = Schema.Struct({
  reservationSet: list(Schema.Struct({ ownerId: Schema.String, instancesSet: list(instance) })),
});

export async function findInstance({ account, query, job, labels }: Allocation, byToken = false) {
  // Use the pinned ID when available. Resolve an interrupted launch by the original
  // token even after handoff. Never accept a second result or a different instance.
  const filter = job.server && !byToken ? { "instance-id": job.server } : { "client-token": job.id };
  const result = await query("DescribeInstances", filters(filter), reservations);
  const matches = rows(result.reservationSet);

  if (!matches.length) return undefined;
  const reservation = one(matches);
  const server = one(rows(reservation.instancesSet));

  if (
    reservation.ownerId !== account ||
    server.clientToken !== job.id ||
    (job.server !== undefined && job.server !== server.instanceId)
  )
    throw new Error("Canopy couldn’t verify the EC2 instance.");
  checkTags(server.tagSet, labels);

  return server;
}

export function attached(server: Instance) {
  const nic = one(rows(server.networkInterfaceSet ?? ""));
  const disk = one(rows(server.blockDeviceMapping ?? ""));

  if (
    disk.deviceName !== server.rootDeviceName ||
    disk.ebs.deleteOnTermination !== "true" ||
    nic.attachment.deleteOnTermination !== "true"
  )
    throw new Error("Check the EC2 root disk and network interface deletion settings.");

  return { disk: disk.ebs.volumeId, nic: nic.networkInterfaceId, group: one(rows(nic.groupSet)).groupId };
}

export function machine(server: Instance, size: string): CloudMachine | undefined {
  const id = server.instanceId;
  const state = server.instanceState.name;

  if (state === "terminated") return undefined;

  if (state !== "running" && state !== "stopped") return { server: id, state: "pending" };

  if (
    server.instanceType !== size ||
    server.iamInstanceProfile !== undefined ||
    server.metadataOptions?.httpTokens !== "required" ||
    server.metadataOptions.httpEndpoint !== "enabled"
  )
    throw new Error("Check the EC2 instance type, IAM profile and metadata settings.");
  attached(server);

  if (state === "stopped") return { server: id, state };

  if (!server.ipAddress) return { server: id, state: "pending" };

  if (!publicIpv4(server.ipAddress)) throw new Error("EC2 didn’t return a public IPv4 address.");

  return { server: id, state, address: server.ipAddress };
}

const volumes = Schema.Struct({
  volumeSet: list(Schema.Struct({ volumeId, encrypted: Schema.String, tagSet: Schema.optional(tagSet) })),
});

const networks = Schema.Struct({
  networkInterfaceSet: list(
    Schema.Struct({ networkInterfaceId, ownerId: Schema.String, tagSet: Schema.optional(tagSet) }),
  ),
});

// Termination implicitly deletes attached devices. Require exactly the ones we tagged,
// then verify that both have disappeared before reporting a completed cleanup.
export async function devicesForJob(api: Allocation, server?: Instance) {
  const filter = filters({ "tag:canopy-job": api.job.id });
  const disks = rows((await api.query("DescribeVolumes", filter, volumes)).volumeSet);
  const nics = rows((await api.query("DescribeNetworkInterfaces", filter, networks)).networkInterfaceSet);

  if (!server) {
    if (disks.length || nics.length) throw new Error("EC2 hasn’t released the worker disk and network interface yet.");

    return;
  }

  const expected = attached(server);
  const disk = one(disks);
  const nic = one(nics);
  checkTags(disk.tagSet, api.labels);
  checkTags(nic.tagSet, api.labels);

  if (
    disk.volumeId !== expected.disk ||
    disk.encrypted !== "true" ||
    nic.networkInterfaceId !== expected.nic ||
    nic.ownerId !== api.account
  )
    throw new Error("Canopy couldn’t verify the EC2 disk or network interface.");
}
