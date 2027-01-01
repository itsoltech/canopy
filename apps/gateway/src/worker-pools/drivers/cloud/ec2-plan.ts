import { Schema } from "effect";
import type { PoolTemplate } from "../../driver.ts";
import { type Account, filters, list, one, rows } from "./ec2-api.ts";

const canonical = "099720109477";
const ubuntu = "ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-amd64-server-";

const images = Schema.Struct({
  imagesSet: list(
    Schema.Struct({
      imageId: Schema.String.check(Schema.isPattern(/^ami-[0-9a-f]{17}$/)),
      imageOwnerId: Schema.Literal(canonical),
      name: Schema.String,
      imageState: Schema.Literal("available"),
      isPublic: Schema.Literal("true"),
      architecture: Schema.Literal("x86_64"),
      virtualizationType: Schema.Literal("hvm"),
      rootDeviceType: Schema.Literal("ebs"),
      rootDeviceName: Schema.String,
      creationDate: Schema.String,
      blockDeviceMapping: list(Schema.Struct({ deviceName: Schema.String, ebs: Schema.optional(Schema.Unknown) })),
    }),
  ),
});

async function image({ query }: Account) {
  const result = await query(
    "DescribeImages",
    {
      "Owner.1": canonical,
      ...filters({
        name: ubuntu + "*",
        architecture: "x86_64",
        "virtualization-type": "hvm",
        "root-device-type": "ebs",
        state: "available",
        "is-public": "true",
      }),
    },
    images,
  );

  // Canonical can include ephemeral mappings as well as the single EBS root.
  const latest = rows(result.imagesSet)
    .filter((ami) => ami.name.startsWith(ubuntu) && /^\d{8}(?:\.\d+)?$/.test(ami.name.slice(ubuntu.length)))
    .sort((a, b) => Date.parse(b.creationDate) - Date.parse(a.creationDate))[0];

  if (
    !latest ||
    !Number.isFinite(Date.parse(latest.creationDate)) ||
    one(rows(latest.blockDeviceMapping).filter((disk) => disk.ebs)).deviceName !== latest.rootDeviceName
  )
    throw new Error("Canopy couldn’t find the Ubuntu 24.04 image for this AWS region.");

  return { image: latest.imageId, root: latest.rootDeviceName };
}

const sizes = Schema.Struct({
  instanceTypeSet: list(
    Schema.Struct({
      instanceType: Schema.String,
      processorInfo: Schema.Struct({ supportedArchitectures: list(Schema.String) }),
      vCpuInfo: Schema.Struct({ defaultVCpus: Schema.String }),
      memoryInfo: Schema.Struct({ sizeInMiB: Schema.String }),
    }),
  ),
});

const offerings = Schema.Struct({
  instanceTypeOfferingSet: list(Schema.Struct({ instanceType: Schema.String, location: Schema.String })),
});

const vpcs = Schema.Struct({
  vpcSet: list(
    Schema.Struct({
      vpcId: Schema.String,
      ownerId: Schema.String,
      isDefault: Schema.Literal("true"),
      state: Schema.Literal("available"),
    }),
  ),
});

const subnets = Schema.Struct({
  subnetSet: list(
    Schema.Struct({
      subnetId: Schema.String,
      ownerId: Schema.String,
      availabilityZone: Schema.String,
      vpcId: Schema.String,
      defaultForAz: Schema.String,
      state: Schema.String,
      availableIpAddressCount: Schema.String,
      assignIpv6AddressOnCreation: Schema.String,
    }),
  ),
});

const routeTables = Schema.Struct({
  routeTableSet: list(
    Schema.Struct({
      vpcId: Schema.String,
      associationSet: list(Schema.Struct({ main: Schema.String, subnetId: Schema.optional(Schema.String) })),
      routeSet: list(
        Schema.Struct({
          destinationCidrBlock: Schema.optional(Schema.String),
          gatewayId: Schema.optional(Schema.String),
          state: Schema.String,
        }),
      ),
    }),
  ),
});

async function network({ query, account }: Account, size: string) {
  const defaults = await query("DescribeVpcs", filters({ "is-default": "true" }), vpcs);
  const vpc = one(rows(defaults.vpcSet));

  if (vpc.ownerId !== account) throw new Error("Check the default VPC in this AWS account.");
  const filter = { "vpc-id": vpc.vpcId };
  const networks = await query("DescribeSubnets", filters({ ...filter, "default-for-az": "true" }), subnets);
  const routes = await query("DescribeRouteTables", filters(filter), routeTables);
  const tables = rows(routes.routeTableSet).filter((table) => table.vpcId === vpc.vpcId);
  const main = tables.find((table) => rows(table.associationSet).some((link) => link.main === "true"));

  const zones = await query(
    "DescribeInstanceTypeOfferings",
    { LocationType: "availability-zone", ...filters({ "instance-type": size }) },
    offerings,
  );

  for (const subnet of rows(networks.subnetSet)) {
    if (
      subnet.vpcId !== vpc.vpcId ||
      subnet.ownerId !== account ||
      subnet.defaultForAz !== "true" ||
      subnet.state !== "available" ||
      subnet.assignIpv6AddressOnCreation !== "false" ||
      !(Number(subnet.availableIpAddressCount) > 0) ||
      !rows(zones.instanceTypeOfferingSet).some(
        (o) => o.instanceType === size && o.location === subnet.availabilityZone,
      )
    )
      continue;

    const table = tables.find((t) => rows(t.associationSet).some((link) => link.subnetId === subnet.subnetId)) ?? main;

    if (
      table &&
      rows(table.routeSet).some(
        (route) =>
          route.destinationCidrBlock === "0.0.0.0/0" && route.state === "active" && route.gatewayId?.startsWith("igw-"),
      )
    )
      return { vpc: vpc.vpcId, subnet: subnet.subnetId };
  }

  throw new Error("EC2 needs an available default subnet with an IPv4 route to the internet in this region.");
}

export async function plan(api: Account, template: PoolTemplate) {
  const size = template.size || "t3.medium";
  const result = await api.query("DescribeInstanceTypes", { "InstanceType.1": size }, sizes);
  const type = one(rows(result.instanceTypeSet));

  if (
    type.instanceType !== size ||
    !rows(type.processorInfo.supportedArchitectures).includes("x86_64") ||
    type.vCpuInfo.defaultVCpus !== String(template.cpus) ||
    type.memoryInfo.sizeInMiB !== String(template.memoryMb)
  )
    throw new Error("Check the EC2 instance type, CPU count and memory. Canopy needs an x86-64 instance.");

  return { size, ...(await image(api)), ...(await network(api, size)) };
}
