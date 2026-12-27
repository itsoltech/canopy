import { publicIpv4 } from "../../../network/public-ipv4.ts";
import { Schema } from "effect";
import { type Allocation, checkTags, filters, list, one, rows, tags, tagSet } from "./ec2-api.ts";

const groupId = Schema.String.check(Schema.isPattern(/^sg-[0-9a-f]{17}$/));

const groups = Schema.Struct({
  securityGroupInfo: list(
    Schema.Struct({
      groupId,
      groupName: Schema.String,
      ownerId: Schema.String,
      tagSet: Schema.optional(tagSet),
    }),
  ),
});

const rules = Schema.Struct({
  securityGroupRuleSet: list(
    Schema.Struct({
      securityGroupRuleId: Schema.String.check(Schema.isPattern(/^sgr-[0-9a-f]{17}$/)),
      groupId,
      groupOwnerId: Schema.String,
      isEgress: Schema.Literals(["true", "false"]),
      ipProtocol: Schema.String,
      fromPort: Schema.optional(Schema.String),
      toPort: Schema.optional(Schema.String),
      cidrIpv4: Schema.optional(Schema.String),
      tagSet: Schema.optional(tagSet),
    }),
  ),
});

const success = Schema.Struct({ return: Schema.Literal("true") });

function source(ip: string) {
  if (!publicIpv4(ip)) throw new Error("EC2 SSH requires an IPv4 address.");

  return ip + "/32";
}

export async function createGroup(api: Allocation, vpc: string, ip: string) {
  const cidr = source(ip);

  const group = await api.query(
    "CreateSecurityGroup",
    {
      GroupName: "canopy-" + api.job.id,
      GroupDescription: "Canopy worker SSH",
      VpcId: vpc,
      ...tags(api.labels, "security-group"),
    },
    Schema.Struct({ groupId }),
  );

  await api.query(
    "AuthorizeSecurityGroupIngress",
    {
      GroupId: group.groupId,
      "IpPermissions.1.IpProtocol": "tcp",
      "IpPermissions.1.FromPort": "22",
      "IpPermissions.1.ToPort": "22",
      "IpPermissions.1.IpRanges.1.CidrIp": cidr,
      ...tags(api.labels, "security-group-rule"),
    },
    success,
  );

  return group.groupId;
}

// Resolve by the immutable group name even after a lost CreateSecurityGroup response.
// A missing or changed tag must block cleanup, not silently exclude the resource.
async function findGroup({ query, job, labels, account }: Allocation) {
  const name = "canopy-" + job.id;
  const result = await query("DescribeSecurityGroups", filters({ "group-name": name }), groups);
  const matches = rows(result.securityGroupInfo);

  if (!matches.length) return undefined;
  const group = one(matches);

  if (group.groupName !== name || group.ownerId !== account) throw new Error("Unexpected EC2 security group.");
  checkTags(group.tagSet, labels);

  return group.groupId;
}

export async function checkIngress(api: Allocation, attached: string, ip?: string) {
  const group = await findGroup(api);

  if (!group || group !== attached) throw new Error("The EC2 security group has changed.");
  const result = await api.query("DescribeSecurityGroupRules", filters({ "group-id": group }), rules);
  const rule = one(rows(result.securityGroupRuleSet).filter((entry) => entry.isEgress === "false"));
  checkTags(rule.tagSet, api.labels);

  if (
    rule.groupId !== group ||
    rule.groupOwnerId !== api.account ||
    rule.ipProtocol !== "tcp" ||
    rule.fromPort !== "22" ||
    rule.toPort !== "22" ||
    !rule.cidrIpv4?.endsWith("/32") ||
    !publicIpv4(rule.cidrIpv4.slice(0, -3))
  )
    throw new Error("The EC2 SSH rule has changed.");

  if (ip === undefined || source(ip) === rule.cidrIpv4) return;

  // Replace the one verified rule in place so the old address never stays authorized.
  await api.query(
    "ModifySecurityGroupRules",
    {
      GroupId: group,
      "SecurityGroupRule.1.SecurityGroupRuleId": rule.securityGroupRuleId,
      "SecurityGroupRule.1.SecurityGroupRule.IpProtocol": "tcp",
      "SecurityGroupRule.1.SecurityGroupRule.FromPort": "22",
      "SecurityGroupRule.1.SecurityGroupRule.ToPort": "22",
      "SecurityGroupRule.1.SecurityGroupRule.CidrIpv4": source(ip),
    },
    success,
  );
}

export async function deleteGroup(api: Allocation) {
  const group = await findGroup(api);

  if (!group) return;
  await api.query("DeleteSecurityGroup", { GroupId: group }, success);

  if (await findGroup(api)) throw new Error("EC2 hasn’t deleted the security group yet.");
}
