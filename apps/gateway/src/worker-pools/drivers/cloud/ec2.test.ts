import { expect, test } from "bun:test";
import { ec2 } from "./ec2.ts";
import type { CloudOptions } from "./provider.ts";

const account = "012345678901";
const job = { id: "46fdd8e1-9679-42ff-9652-7f07572721c3", nonce: "af".repeat(16), scope: account + ":eu-central-1" };
const server = "i-0123456789abcdef0";
const known = { ...job, server };
const group = "sg-0123456789abcdef0";
const rule = "sgr-0123456789abcdef0";
const disk = "vol-0123456789abcdef0";
const nic = "eni-0123456789abcdef0";
const launch = { sourceIp: "9.9.9.9", publicKey: "ssh-ed25519 test", userData: "#!/bin/bash\necho 'test+key'" };

const options: CloudOptions = {
  access: {
    infrastructure: "ec2",
    settings: {},
    credentials: { accessKeyId: "test", secretAccessKey: "example", sessionToken: "temporary" },
  },
  template: {
    id: "build",
    name: "Build",
    driver: "ec2",
    image: "canopy:auto",
    gatewayUrl: "",
    fingerprint: "",
    cpus: 2,
    memoryMb: 4096,
    size: "",
    ttlMinutes: 60,
    profileId: "default",
    provider: "codex",
    hourlyUsd: 1,
    command: "",
    projectIds: [],
  },
};

const labels = `<tagSet>
  <item><key>canopy-job</key><value>${job.id}</value></item>
  <item><key>canopy-pool</key><value>build</value></item>
  <item><key>canopy-allocation</key><value>${job.nonce}</value></item>
</tagSet>`;

const attachment = `<networkInterfaceSet><item>
  <networkInterfaceId>${nic}</networkInterfaceId>
  <attachment><deleteOnTermination>true</deleteOnTermination></attachment>
  <groupSet><item><groupId>${group}</groupId></item></groupSet>
</item></networkInterfaceSet>
<rootDeviceName>/dev/sda1</rootDeviceName>
<blockDeviceMapping><item><deviceName>/dev/sda1</deviceName><ebs>
  <volumeId>${disk}</volumeId><deleteOnTermination>true</deleteOnTermination>
</ebs></item></blockDeviceMapping>`;

function instance(state: string) {
  return `<ownerId>${account}</ownerId><instancesSet><item>
    <instanceState><name>${state}</name></instanceState><instanceId>${server}</instanceId>
    <clientToken>${job.id}</clientToken><instanceType>t3.medium</instanceType><ipAddress>8.8.8.8</ipAddress>
    <metadataOptions><httpTokens>required</httpTokens><httpEndpoint>enabled</httpEndpoint></metadataOptions>
    ${state === "terminated" ? "" : attachment}${labels}
  </item></instancesSet>`;
}

function inventory(state: string) {
  return state ? `<reservationSet><item>${instance(state)}</item></reservationSet>` : "<reservationSet/>";
}

function changed(state: string) {
  return `<instancesSet><item><instanceId>${server}</instanceId><currentState><name>${state}</name></currentState></item></instancesSet>`;
}

function ami(id: string, month: string) {
  return `<item><imageId>${id}</imageId><imageOwnerId>099720109477</imageOwnerId>
    <imageState>available</imageState><isPublic>true</isPublic><architecture>x86_64</architecture>
    <name>ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-amd64-server-2025${month}01</name>
    <virtualizationType>hvm</virtualizationType><creationDate>2025-${month}-01T00:00:00.000Z</creationDate>
    <rootDeviceName>/dev/sda1</rootDeviceName><rootDeviceType>ebs</rootDeviceType>
    <blockDeviceMapping><item><deviceName>/dev/sda1</deviceName><ebs><volumeType>gp3</volumeType></ebs></item>
    <item><deviceName>/dev/sdb</deviceName><virtualName>ephemeral0</virtualName></item></blockDeviceMapping>
  </item>`;
}

const responses = {
  GetCallerIdentity: `<GetCallerIdentityResult><Account>${account}</Account></GetCallerIdentityResult>`,
  DescribeInstanceTypes: `<instanceTypeSet><item><instanceType>t3.medium</instanceType>
    <processorInfo><supportedArchitectures><item>x86_64</item></supportedArchitectures></processorInfo>
    <vCpuInfo><defaultVCpus>2</defaultVCpus></vCpuInfo><memoryInfo><sizeInMiB>4096</sizeInMiB></memoryInfo>
  </item></instanceTypeSet>`,
  DescribeImages: `<imagesSet>${ami("ami-0123456789abcdef0", "03")}${ami("ami-0123456789abcdef1", "01")}</imagesSet>`,
  DescribeVpcs: `<vpcSet><item><ownerId>${account}</ownerId><vpcId>vpc-default</vpcId>
    <isDefault>true</isDefault><state>available</state></item></vpcSet>`,
  DescribeSubnets: `<subnetSet><item><ownerId>${account}</ownerId><vpcId>vpc-default</vpcId><defaultForAz>true</defaultForAz>
    <subnetId>subnet-public</subnetId><state>available</state><availabilityZone>eu-central-1b</availabilityZone>
    <availableIpAddressCount>25</availableIpAddressCount><assignIpv6AddressOnCreation>false</assignIpv6AddressOnCreation>
  </item></subnetSet>`,
  DescribeRouteTables: `<routeTableSet><item><vpcId>vpc-default</vpcId>
    <associationSet><item><main>true</main></item></associationSet>
    <routeSet><item><state>active</state><gatewayId>igw-test</gatewayId><destinationCidrBlock>0.0.0.0/0</destinationCidrBlock></item></routeSet>
  </item></routeTableSet>`,
  DescribeInstanceTypeOfferings: `<instanceTypeOfferingSet><item><instanceType>t3.medium</instanceType>
    <location>eu-central-1b</location></item></instanceTypeOfferingSet>`,
  CreateSecurityGroup: `<return>true</return><groupId>${group}</groupId>`,
  AuthorizeSecurityGroupIngress: "<return>true</return>",
  RunInstances: instance("pending"),
  DescribeInstances: inventory("running"),
  DescribeSecurityGroups: `<securityGroupInfo><item><groupId>${group}</groupId><groupName>canopy-${job.id}</groupName>
    <ownerId>${account}</ownerId>${labels}</item></securityGroupInfo>`,
  DescribeSecurityGroupRules: `<securityGroupRuleSet><item><securityGroupRuleId>${rule}</securityGroupRuleId>
    <groupId>${group}</groupId><groupOwnerId>${account}</groupOwnerId><isEgress>false</isEgress>
    <ipProtocol>tcp</ipProtocol><fromPort>22</fromPort><toPort>22</toPort><cidrIpv4>9.9.9.9/32</cidrIpv4>${labels}
  </item></securityGroupRuleSet>`,
  DescribeVolumes: `<volumeSet><item><volumeId>${disk}</volumeId><encrypted>true</encrypted>${labels}</item></volumeSet>`,
  DescribeNetworkInterfaces: `<networkInterfaceSet><item><ownerId>${account}</ownerId>
    <networkInterfaceId>${nic}</networkInterfaceId>${labels}</item></networkInterfaceSet>`,
  ModifySecurityGroupRules: "<return>true</return>",
  StopInstances: changed("stopping"),
  StartInstances: changed("pending"),
  TerminateInstances: changed("shutting-down"),
  DeleteSecurityGroup: "<return>true</return>",
};

function fixture() {
  const calls: { action: string; args: Record<string, string>; request: Request }[] = [];
  const replies = { ...responses };
  const faults = new Map<string, () => Response>();

  async function send(request: Request) {
    const { Action: action = "", ...args } = Object.fromEntries(new URLSearchParams(await request.text()));
    calls.push({ action, args, request });

    const fault = faults.get(action);

    if (fault) return fault();
    const xml = Object.entries(replies).find(([name]) => name === action)?.[1];

    if (!xml) throw new Error("Unexpected request.");

    if (action === "DeleteSecurityGroup") replies["DescribeSecurityGroups"] = "<securityGroupInfo/>";

    return new Response(`<?xml version="1.0"?><${action}Response>${xml}</${action}Response>`);
  }

  return {
    api: ec2(options, send),
    send,
    replies,
    faults,
    calls,
    mutations: () =>
      calls.flatMap(({ action }) => (action === "GetCallerIdentity" || action.startsWith("Describe") ? [] : [action])),
    params: (action: string) => calls.find((call) => call.action === action)?.args,
  };
}

test("EC2 preflight checks the official image, CPU, network and signed regional endpoints before any write", async () => {
  const { api, calls, params, replies, mutations } = fixture();
  expect(await api.scope?.()).toBe(job.scope);
  await api.probe();

  for (const { action, request, args } of calls) {
    const service = action === "GetCallerIdentity" ? "sts" : "ec2";
    expect(request.url).toBe(`https://${service}.eu-central-1.amazonaws.com/`);
    expect(request.method).toBe("POST");
    expect(request.redirect).toBe("error");
    expect(request.headers.get("authorization")?.includes(`/eu-central-1/${service}/aws4_request`)).toBe(true);
    expect(request.headers.has("x-amz-security-token")).toBe(true);
    expect(args["Version"]).toBe(service === "sts" ? "2011-06-15" : "2016-11-15");
  }

  expect(params("DescribeImages")?.["Owner.1"]).toBe("099720109477");
  replies["DescribeImages"] = responses.DescribeImages.replace("099720109477", account);
  await expect(api.probe()).rejects.toThrow("DescribeImages");
  replies["DescribeImages"] = responses.DescribeImages;
  replies["DescribeInstanceTypes"] = responses.DescribeInstanceTypes.replace("4096", "2048");
  await expect(api.probe()).rejects.toThrow("memory");
  replies["DescribeInstanceTypes"] = responses.DescribeInstanceTypes;
  replies["DescribeRouteTables"] = responses.DescribeRouteTables.replace("igw-test", "nat-test");
  await expect(api.create(job, launch)).rejects.toThrow("network");
  expect(mutations()).toEqual([]);
});

test("EC2 launches once with just the gateway SSH source and tags every resource at creation", async () => {
  const { api, params, mutations } = fixture();
  await expect(api.create(job, { ...launch, sourceIp: "0.0.0.0/0" })).rejects.toThrow("startup");
  expect(await api.create(job, launch)).toBe(server);
  expect(mutations()).toEqual(["CreateSecurityGroup", "AuthorizeSecurityGroupIngress", "RunInstances"]);
  expect(params("CreateSecurityGroup")).toMatchObject({ GroupName: "canopy-" + job.id, VpcId: "vpc-default" });
  expect(params("AuthorizeSecurityGroupIngress")).toMatchObject({
    GroupId: group,
    "IpPermissions.1.IpProtocol": "tcp",
    "IpPermissions.1.FromPort": "22",
    "IpPermissions.1.ToPort": "22",
    "IpPermissions.1.IpRanges.1.CidrIp": "9.9.9.9/32",
  });
  const run = params("RunInstances");
  expect(run).toMatchObject({
    ImageId: "ami-0123456789abcdef0",
    InstanceType: "t3.medium",
    ClientToken: job.id,
    MinCount: "1",
    MaxCount: "1",
    UserData: Buffer.from(launch.userData).toString("base64"),
    "NetworkInterface.1.SubnetId": "subnet-public",
    "NetworkInterface.1.SecurityGroupId.1": group,
    "NetworkInterface.1.AssociatePublicIpAddress": "true",
    "NetworkInterface.1.DeleteOnTermination": "true",
    "BlockDeviceMapping.1.DeviceName": "/dev/sda1",
    "BlockDeviceMapping.1.Ebs.Encrypted": "true",
    "BlockDeviceMapping.1.Ebs.DeleteOnTermination": "true",
    "MetadataOptions.HttpTokens": "required",
    "MetadataOptions.HttpEndpoint": "enabled",
  });
  expect(Object.keys(run ?? {}).some((key) => /IamInstanceProfile|KeyName|NetworkInterface\.2/.test(key))).toBe(false);

  for (const [action, resources] of [
    ["CreateSecurityGroup", ["security-group"]],
    ["AuthorizeSecurityGroupIngress", ["security-group-rule"]],
    ["RunInstances", ["instance", "volume", "network-interface"]],
  ] as const) {
    for (const [i, resource] of resources.entries()) {
      const prefix = "TagSpecification." + (i + 1);
      expect(params(action)).toMatchObject({
        [prefix + ".ResourceType"]: resource,
        [prefix + ".Tag.1.Key"]: "canopy-job",
        [prefix + ".Tag.1.Value"]: job.id,
        [prefix + ".Tag.2.Key"]: "canopy-pool",
        [prefix + ".Tag.2.Value"]: "build",
        [prefix + ".Tag.3.Key"]: "canopy-allocation",
        [prefix + ".Tag.3.Value"]: job.nonce,
      });
    }
  }
});

test("EC2 changes only the original SSH rule and rejects foreign or widened access", async () => {
  const { api, replies, mutations, params } = fixture();
  await api.allow(known, launch.sourceIp);
  replies["DescribeSecurityGroupRules"] = responses.DescribeSecurityGroupRules.replace(job.nonce, "0".repeat(32));
  await expect(api.allow(known, "1.1.1.1")).rejects.toThrow("ownership tags");
  replies["DescribeSecurityGroupRules"] = responses.DescribeSecurityGroupRules.replace("9.9.9.9/32", "0.0.0.0/0");
  await expect(api.allow(known, "1.1.1.1")).rejects.toThrow("SSH rule");
  replies["DescribeSecurityGroupRules"] = responses.DescribeSecurityGroupRules;
  await api.allow(known, "1.1.1.1");
  expect(mutations()).toEqual(["ModifySecurityGroupRules"]);
  expect(params("ModifySecurityGroupRules")).toMatchObject({
    GroupId: group,
    "SecurityGroupRule.1.SecurityGroupRuleId": rule,
    "SecurityGroupRule.1.SecurityGroupRule.CidrIpv4": "1.1.1.1/32",
    "SecurityGroupRule.1.SecurityGroupRule.IpProtocol": "tcp",
    "SecurityGroupRule.1.SecurityGroupRule.FromPort": "22",
    "SecurityGroupRule.1.SecurityGroupRule.ToPort": "22",
  });
});

test("EC2 refuses to mutate after account, region, instance or disk ownership changes", async () => {
  const { api, send, replies, mutations } = fixture();
  replies["GetCallerIdentity"] = responses.GetCallerIdentity.replace(account, "111111111111");
  await expect(api.destroy(known)).rejects.toThrow("account or region");
  replies["GetCallerIdentity"] = responses.GetCallerIdentity;
  const other = ec2({ ...options, access: { ...options.access, settings: { region: "us-west-2" } } }, send);
  await expect(other.stop(known)).rejects.toThrow("account or region");
  await expect(api.destroy({ ...job, server: "i-11111111111111111" })).rejects.toThrow("verify the EC2 instance");
  replies["DescribeInstances"] = responses.DescribeInstances.replace(job.nonce, "0".repeat(32));
  await expect(api.stop(known)).rejects.toThrow("ownership tags");
  replies["DescribeInstances"] = inventory("stopped").replace("build", "other");
  await expect(api.start(known)).rejects.toThrow("ownership tags");
  replies["DescribeInstances"] = responses.DescribeInstances;
  replies["DescribeVolumes"] = responses.DescribeVolumes.replace(disk, "vol-11111111111111111");
  await expect(api.destroy(known)).rejects.toThrow("disk or network interface");
  expect(mutations()).toEqual([]);
});

test("EC2 distinguishes transitional states from verified absence and does not repeat power commands", async () => {
  const { api, replies, mutations } = fixture();
  expect(await api.inspect(known)).toEqual({ server, state: "running", address: "8.8.8.8" });
  await api.stop(known);
  replies["DescribeInstances"] = inventory("stopping");
  expect(await api.inspect(known)).toEqual({ server, state: "pending" });
  await api.stop(known);
  replies["DescribeInstances"] = inventory("stopped");
  await api.stop(known);
  expect(await api.inspect(known)).toEqual({ server, state: "stopped" });
  await api.start(known);
  replies["DescribeInstances"] = inventory("pending");
  await api.start(known);
  expect(await api.inspect(known)).toEqual({ server, state: "pending" });
  replies["DescribeInstances"] = inventory("");
  expect(await api.inspect(known)).toEqual({ server, state: "pending" });
  await expect(api.destroy(known)).rejects.toThrow("hasn’t released");
  replies["DescribeInstances"] = inventory("terminated");
  expect(await api.inspect(known)).toBeUndefined();
  expect(mutations()).toEqual(["StopInstances", "StartInstances"]);
});

test("EC2 confirms a purged instance by ID and token after a restart before removing its group", async () => {
  const { api, replies, calls, mutations } = fixture();
  replies["DescribeInstances"] = inventory("");
  replies["DescribeVolumes"] = "<volumeSet/>";
  replies["DescribeNetworkInterfaces"] = "<networkInterfaceSet/>";
  await api.destroy(known);
  expect(
    calls.flatMap(({ action, args }) => (action === "DescribeInstances" ? [args["Filter.1.Value.1"]] : [])),
  ).toEqual([server, job.id]);
  expect(mutations()).toEqual(["DeleteSecurityGroup"]);
});

test("EC2 recovers an interrupted firewall by job and verifies deletion, even without an instance ID", async () => {
  const { api, send, replies, params, faults, mutations } = fixture();
  faults.set("CreateSecurityGroup", () => {
    throw new Error("sensitive provider text");
  });
  await expect(api.create(job, launch)).rejects.toThrow("AWS CreateSecurityGroup failed. Check access and region.");

  const restarted = ec2(options, send);
  replies["DescribeInstances"] = inventory("");
  replies["DescribeVolumes"] = "<volumeSet/>";
  replies["DescribeNetworkInterfaces"] = "<networkInterfaceSet/>";
  replies["DescribeSecurityGroups"] = responses.DescribeSecurityGroups.replace(job.nonce, "foreign");
  await expect(restarted.destroy(job)).rejects.toThrow("ownership tags");
  replies["DescribeSecurityGroups"] = responses.DescribeSecurityGroups;
  faults.set(
    "DeleteSecurityGroup",
    () => new Response("<DeleteSecurityGroupResponse><return>true</return></DeleteSecurityGroupResponse>"),
  );
  await expect(restarted.destroy(job)).rejects.toThrow("hasn’t deleted");
  faults.delete("DeleteSecurityGroup");
  await restarted.destroy(job);
  expect(params("DescribeSecurityGroups")).toMatchObject({
    "Filter.1.Name": "group-name",
    "Filter.1.Value.1": "canopy-" + job.id,
  });
  expect(params("DeleteSecurityGroup")?.["GroupId"]).toBe(group);
  expect(mutations()).toEqual(["CreateSecurityGroup", "DeleteSecurityGroup", "DeleteSecurityGroup"]);
});

test("EC2 reconciles a lost paid launch response without replay and waits for devices before removing the group", async () => {
  const { api, send, replies, params, faults, mutations } = fixture();
  faults.set("RunInstances", () => new Response("sensitive provider text", { status: 503 }));
  await expect(api.create(job, launch)).rejects.toThrow("AWS RunInstances failed. Check access and region.");
  const restarted = ec2(options, send);
  expect(await restarted.inspect(job)).toEqual({ server, state: "running", address: "8.8.8.8" });
  expect(params("DescribeInstances")).toMatchObject({ "Filter.1.Name": "client-token", "Filter.1.Value.1": job.id });
  await expect(restarted.destroy(job)).rejects.toThrow("terminating");
  replies["DescribeInstances"] = inventory("shutting-down");
  await expect(restarted.destroy(known)).rejects.toThrow("terminating");
  replies["DescribeInstances"] = inventory("terminated");
  replies["DescribeNetworkInterfaces"] = "<networkInterfaceSet/>";
  await expect(restarted.destroy(known)).rejects.toThrow("hasn’t released");
  replies["DescribeVolumes"] = "<volumeSet/>";
  await restarted.destroy(known);
  expect(params("TerminateInstances")?.["InstanceId.1"]).toBe(server);
  expect(mutations()).toEqual([
    "CreateSecurityGroup",
    "AuthorizeSecurityGroupIngress",
    "RunInstances",
    "TerminateInstances",
    "DeleteSecurityGroup",
  ]);
});

test("EC2 fails closed on truncated, oversized and redirected responses", async () => {
  const { api, replies, faults, mutations } = fixture();
  replies["DescribeInstances"] = inventory("") + "<nextToken>more</nextToken>";
  await expect(api.destroy(job)).rejects.toThrow("DescribeInstances");
  replies["DescribeInstances"] = inventory("") + "<unused>" + "x".repeat(2_100_000) + "</unused>";
  await expect(api.destroy(job)).rejects.toThrow("DescribeInstances");
  faults.set("DescribeInstances", () => Response.redirect("https://example.test/"));
  await expect(api.inspect(job)).rejects.toThrow("DescribeInstances");
  expect(mutations()).toEqual([]);
});
