import { Schema } from "effect";

export const cutoverRunId = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
);

export const cutoverDigest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

export const byteCount = Schema.Number.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
);

const milliseconds = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));
const postgresMajor = Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 10, maximum: 214748 }));
const sqliteVersion = { engine: Schema.Literal("sqlite"), sqliteSchemaVersion: byteCount };

export const capacitySchema = Schema.Union([
  Schema.Struct({ postgresMajor, databaseBytes: byteCount }),
  Schema.Struct({ ...sqliteVersion, databaseBytes: byteCount }),
]);

const base = { version: Schema.Literal(1), runId: cutoverRunId };

const bundleSize = {
  manifestBytes: byteCount.check(Schema.isLessThanOrEqualTo(8192)),
  archiveBytes: byteCount,
};

export const cutoverKey = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/));

const bundle = {
  ...bundleSize,
  key: cutoverKey,
};

export const desktopDeviceSchema = Schema.Struct({
  id: Schema.String.check(Schema.isUUID()),
  tokenHash: cutoverDigest,
  name: Schema.String.check(
    Schema.isMaxLength(100),
    Schema.makeFilter((name) => name.length > 0 && name === name.trim() && !/[\p{Cc}]/u.test(name)),
  ),
  platform: Schema.Literals(["darwin", "linux", "win32"]),
});

export type DesktopCutoverDevice = typeof desktopDeviceSchema.Type;

export const cutoverRoutesSchema = Schema.Struct({
  fingerprint: cutoverDigest,
  addresses: Schema.Array(Schema.String).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
});

export type CutoverRoutes = typeof cutoverRoutesSchema.Type;

const approval = Schema.Struct({
  reviewDigest: cutoverDigest,
  conflictChoices: Schema.Record(Schema.String, Schema.Literals(["source", "target"])),
  approvedSecretIds: Schema.Array(Schema.String),
});

const requestSchema = Schema.Union([
  Schema.Struct({ ...base, action: Schema.Literal("prepare"), postgresMajor, databaseBytes: byteCount }),
  Schema.Struct({ ...base, action: Schema.Literal("prepare"), ...sqliteVersion, databaseBytes: byteCount }),
  Schema.Struct({ ...base, ...bundle, action: Schema.Literals(["trial", "import"]) }),
  Schema.Struct({
    ...base,
    action: Schema.Literal("activate"),
    archiveSha256: cutoverDigest,
    desktopDevice: Schema.optional(desktopDeviceSchema),
  }),
  Schema.Struct({ ...base, action: Schema.Literals(["status", "abort"]) }),
  Schema.Struct({
    ...base,
    ...bundleSize,
    action: Schema.Literal("join-prepare"),
  }),
  Schema.Struct({
    ...base,
    action: Schema.Literal("join-import"),
    archiveSha256: cutoverDigest,
    approval,
    desktopDevice: Schema.optional(desktopDeviceSchema),
    secretBytes: byteCount.check(Schema.isLessThanOrEqualTo(16 * 1024 * 1024)),
  }),
  Schema.Struct({
    ...base,
    action: Schema.Literal("join-review"),
    archiveSha256: cutoverDigest,
    desktopDevice: Schema.optional(desktopDeviceSchema),
  }),
  Schema.Struct({ ...base, action: Schema.Literals(["join-status", "join-abort"]) }),
]);

export const decodeRequest = Schema.decodeUnknownSync(Schema.fromJsonString(requestSchema), {
  onExcessProperty: "error",
});

export type CutoverRequest = typeof requestSchema.Type;

export type BundleRequest = Extract<CutoverRequest, { manifestBytes: number }>;

export type JoinRequest = Extract<CutoverRequest, { action: `join-${string}` }>;

export type MoveRequest = Exclude<CutoverRequest, JoinRequest>;

const count = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));

const trialFields = {
  archiveSha256: cutoverDigest,
  schemaMigration: byteCount,
  nodeId: Schema.NullOr(cutoverDigest),
  certificateSha256: Schema.NullOr(cutoverDigest),
  receiveMs: milliseconds,
  restoreMs: milliseconds,
  verifyMs: milliseconds,
  sample: Schema.Struct({ threads: count, workers: count, devices: count, attachments: count }),
};

export const trialProofSchema = Schema.Union([
  Schema.Struct({ ...trialFields, postgresMajor }),
  Schema.Struct({ ...trialFields, ...sqliteVersion }),
]);

export const targetStateSchema = Schema.Struct({
  ...base,
  phase: Schema.Literals(["absent", "prepared", "trialed", "restored", "activating", "active", "aborted"]),
  trial: Schema.optional(trialProofSchema),
  routes: Schema.optional(cutoverRoutesSchema),
  archiveSha256: Schema.optional(cutoverDigest),
});

export type CutoverTargetState = typeof targetStateSchema.Type;

export const decodeTargetState = Schema.decodeUnknownSync(Schema.fromJsonString(targetStateSchema), {
  onExcessProperty: "error",
});
