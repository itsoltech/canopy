import { Schema } from "effect";
import { publicIpv4 } from "../../../network/public-ipv4.ts";
import { LaunchRejected, type PoolTemplate } from "../../driver.ts";
import { type Allocation, aws, checkTags, list, one, rows, type Send, tags, tagSet } from "./ec2-api.ts";
import { checkIngress, createGroup, deleteGroup } from "./ec2-firewall.ts";
import { plan } from "./ec2-plan.ts";
import { attached, devicesForJob, findInstance, instanceId, machine } from "./ec2-resources.ts";
import type { CloudJob, CloudLaunch, CloudOptions, CloudProvider } from "./provider.ts";

const launchResult = Schema.Struct({
  ownerId: Schema.String,
  instancesSet: list(Schema.Struct({ instanceId, clientToken: Schema.String, tagSet: Schema.optional(tagSet) })),
});

const changeResult = Schema.Struct({
  instancesSet: list(Schema.Struct({ instanceId, currentState: Schema.Struct({ name: Schema.String }) })),
});

async function launch(api: Allocation, template: PoolTemplate, input: CloudLaunch) {
  const { userData, sourceIp } = input;

  if (api.job.server) throw new Error("The EC2 worker has already been allocated.");

  if (!publicIpv4(sourceIp) || !userData.startsWith("#!") || Buffer.byteLength(userData) > 16_384)
    throw new LaunchRejected("Check the EC2 worker startup settings.");

  const selected = await plan(api, template).catch(() => {
    throw new LaunchRejected("Check the EC2 pool settings and default network.");
  });

  const group = await createGroup(api, selected.vpc, sourceIp);

  const reservation = await api.query(
    "RunInstances",
    {
      ClientToken: api.job.id,
      ImageId: selected.image,
      InstanceType: selected.size,
      MinCount: "1",
      MaxCount: "1",
      InstanceInitiatedShutdownBehavior: "stop",
      // The script installs the one-time SSH key. No EC2 key pair or IAM profile.
      UserData: Buffer.from(userData).toString("base64"),
      "MetadataOptions.HttpEndpoint": "enabled",
      "MetadataOptions.HttpTokens": "required",
      "MetadataOptions.HttpPutResponseHopLimit": "1",
      "MetadataOptions.InstanceMetadataTags": "disabled",
      "NetworkInterface.1.DeviceIndex": "0",
      "NetworkInterface.1.SubnetId": selected.subnet,
      "NetworkInterface.1.SecurityGroupId.1": group,
      "NetworkInterface.1.AssociatePublicIpAddress": "true",
      "NetworkInterface.1.DeleteOnTermination": "true",
      "BlockDeviceMapping.1.DeviceName": selected.root,
      "BlockDeviceMapping.1.Ebs.VolumeType": "gp3",
      "BlockDeviceMapping.1.Ebs.Encrypted": "true",
      "BlockDeviceMapping.1.Ebs.DeleteOnTermination": "true",
      ...tags(api.labels, "instance", "volume", "network-interface"),
    },
    launchResult,
  );

  const instance = one(rows(reservation.instancesSet));

  if (reservation.ownerId !== api.account || instance.clientToken !== api.job.id)
    throw new Error("Unexpected EC2 launch response.");

  if (instance.tagSet) checkTags(instance.tagSet, api.labels);

  return instance.instanceId;
}

async function change(api: Allocation, action: "StartInstances" | "StopInstances" | "TerminateInstances", id: string) {
  const result = await api.query(action, { "InstanceId.1": id }, changeResult);
  const row = one(rows(result.instancesSet));

  if (row.instanceId !== id) throw new Error("Unexpected EC2 instance state change.");

  return row.currentState.name;
}

async function destroy(api: Allocation) {
  const instance = await findInstance(api);

  if (instance && instance.instanceState.name !== "terminated") {
    if (instance.instanceState.name === "shutting-down") throw new Error("EC2 is terminating the worker.");
    await devicesForJob(api, instance);

    if ((await change(api, "TerminateInstances", instance.instanceId)) !== "terminated")
      throw new Error("EC2 is terminating the worker.");
  }

  // The gateway waits out an ambiguous launch before cleaning by job alone.
  // EC2 also refuses to delete a group still attached to any network interface.
  await devicesForJob(api);

  // EC2 drops terminated instances from its inventory. If a restart missed the
  // terminal state, check the token independently after verifying device removal.
  if (!instance && api.job.server && (await findInstance(api, true)))
    throw new Error("EC2 hasn’t confirmed instance termination.");

  await deleteGroup(api);
}

export function ec2(options: CloudOptions, send: Send = fetch): CloudProvider {
  const identify = aws(options, send);
  const { template } = options;
  const size = template.size || "t3.medium";

  async function allocation(job: CloudJob): Promise<Allocation> {
    if (
      !Schema.is(Schema.String.check(Schema.isUUID()))(job.id) ||
      !/^[a-f0-9]{32}$/.test(job.nonce) ||
      (job.server !== undefined && !Schema.is(instanceId)(job.server))
    )
      throw new Error("Invalid EC2 allocation.");

    const labels = { "canopy-job": job.id, "canopy-pool": template.id, "canopy-allocation": job.nonce };

    return { ...(await identify(job)), job, labels };
  }

  return {
    async scope() {
      return (await identify()).scope;
    },
    async probe() {
      await plan(await identify(), template);
    },
    async create(job, input) {
      return launch(await allocation(job), template, input);
    },
    async inspect(job) {
      const instance = await findInstance(await allocation(job));

      if (!instance) return job.server ? { server: job.server, state: "pending" } : undefined;

      return machine(instance, size);
    },
    async allow(job, sourceIp) {
      const api = await allocation(job);
      const instance = await findInstance(api);

      if (!instance || machine(instance, size)?.state !== "running") throw new Error("The EC2 worker isn’t running.");

      await checkIngress(api, attached(instance).group, sourceIp);
    },
    async start(job) {
      const api = await allocation(job);
      const instance = await findInstance(api);

      if (!instance) throw new Error("Canopy couldn’t find the EC2 worker.");
      const state = machine(instance, size)?.state;

      if (state === "running" || instance.instanceState.name === "pending") return;

      if (state !== "stopped") throw new Error("The EC2 worker isn’t ready to start.");
      await checkIngress(api, attached(instance).group);
      const next = await change(api, "StartInstances", instance.instanceId);

      if (next !== "pending" && next !== "running") throw new Error("EC2 didn’t start the worker.");
    },
    async stop(job) {
      const api = await allocation(job);
      const instance = await findInstance(api);

      if (!instance) throw new Error("Canopy couldn’t find the EC2 worker.");
      const state = instance.instanceState.name;

      if (state === "stopped" || state === "stopping" || state === "terminated" || state === "shutting-down") return;

      if (state !== "running") throw new Error("The EC2 worker isn’t ready to stop.");
      const next = await change(api, "StopInstances", instance.instanceId);

      if (next !== "stopping" && next !== "stopped") throw new Error("EC2 didn’t stop the worker.");
    },
    async destroy(job) {
      await destroy(await allocation(job));
    },
  };
}
