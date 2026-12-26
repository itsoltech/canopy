import { Provider } from "@canopy/contracts";
import { Schema } from "effect";

const text = (limit: number) => Schema.String.check(Schema.isMaxLength(limit));
const integer = (minimum: number, maximum: number) => Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const positive = Schema.Finite.check(Schema.isGreaterThan(0));
const counter = integer(0, Number.MAX_SAFE_INTEGER);
const index = integer(0, 2147483647);
const digest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const bytes = integer(0, 16 * 1024 ** 3);
const path = text(256);
const paths = Schema.Array(path).check(Schema.isMaxLength(16));

export const researchAsset = Schema.Struct({ path, digest, bytes });
export const researchAssets = Schema.Array(researchAsset).check(Schema.isMaxLength(16));
export const researchAssetRef = Schema.Struct({ runId: text(64), index: integer(-1, 2147483647), path });

export const researchTransfer = Schema.Struct({
  verb: Schema.Literals(["publish", "probe", "read", "write", "restore", "remove", "removeScenario"]),
  scope: Schema.String.check(Schema.isUUID()),
  path: Schema.optional(path),
  digest: Schema.optional(digest),
  bytes: Schema.optional(bytes),
  offset: Schema.optional(bytes),
});

export const researchTransferResult = Schema.Struct({ digest, bytes, offset: integer(-1, 16 * 1024 ** 3) });

export const researchFiles = Schema.Struct({
  scope: Schema.String.check(Schema.isUUID()),
  inputs: researchAssets,
  outputPaths: paths,
});

export const researchPoolPlan = Schema.Struct({
  poolId: text(128),
  count: integer(1, 7),
  maxCostUsd: positive,
  revision: Schema.optional(text(256)),
  estimatedUsd: Schema.optional(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  name: Schema.optional(text(256)),
});

export const researchFleet = Schema.Struct({
  parallelism: integer(1, 8),
  workspaceIds: Schema.Array(text(64)).check(Schema.isMaxLength(7)),
  dataPaths: paths,
  outputPaths: paths,
  inputs: Schema.optional(researchAssets),
  reuse: Schema.optional(Schema.Array(researchAssetRef).check(Schema.isMaxLength(16))),
  pool: Schema.optional(researchPoolPlan),
});

export const researchAgent = Schema.Struct({
  role: Schema.Literals(["researcher", "implementer", "reviewer"]),
  provider: Schema.Literals([Provider.CLAUDE, Provider.CODEX, Provider.GROK, Provider.ANTIGRAVITY, Provider.ACP]),
  profileId: text(256),
  model: text(256),
  effort: text(64),
  reason: text(512),
});

export const researchNode = Schema.Struct({
  workerId: Schema.String,
  workspaceId: Schema.String,
  name: Schema.String,
  status: Schema.Literals(["ready", "waiting", "transferring", "measuring", "offline", "released", "failed"]),
  round: Schema.optional(index),
  completed: counter,
  transferredBytes: counter,
  reusedBytes: counter,
  pool: Schema.optional(Schema.Boolean),
  leaseId: Schema.optional(Schema.String),
  costUsd: Schema.optional(Schema.Finite),
});

export const researchInfrastructure = Schema.Struct({
  nodes: Schema.Array(researchNode).check(Schema.isMaxLength(8)),
  pending: Schema.Array(index).check(Schema.isMaxLength(8)),
  message: Schema.String,
});

export type ResearchAsset = typeof researchAsset.Type;

export type ResearchAssetRef = typeof researchAssetRef.Type;

export type ResearchFleet = typeof researchFleet.Type;

export type ResearchAgent = typeof researchAgent.Type;

export type ResearchNode = typeof researchNode.Type;

export type ResearchPoolPlan = typeof researchPoolPlan.Type;

export type ResearchInfrastructure = typeof researchInfrastructure.Type;

export type ResearchTransfer = typeof researchTransfer.Type;

export type ResearchTransferResult = typeof researchTransferResult.Type;

export type ResearchFiles = typeof researchFiles.Type;
