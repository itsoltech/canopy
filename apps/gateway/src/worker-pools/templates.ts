import { boatAutoImage } from "@canopy/domain/pool-editor";
import { Option, Schema } from "effect";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { InvalidError } from "../errors.ts";
import { INSTANCE_ID, NATIVE_ID } from "../store/instance-config.ts";
import type { PoolTemplate } from "./driver.ts";

const integer = (minimum: number, maximum: number) => Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const text = (max: number) => Schema.NonEmptyString.check(Schema.isMaxLength(max), Schema.isPattern(/^[^\p{Cc}]+$/u));

export const httpsOrigin = text(2048).check(
  Schema.isPattern(/^https:\/\/[^\s/?#@\\]+\/?$/i),
  Schema.makeFilter((value) => {
    const url = URL.parse(value);

    return url?.protocol === "https:" && url.port !== "0";
  }),
);

const template = Schema.Struct({
  id: text(63).check(Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)),
  name: text(80).check(Schema.isPattern(/\S/)),
  driver: Schema.Literals(["docker", "boat", "external"]),
  gatewayUrl: httpsOrigin,
  fingerprint: Schema.optionalKey(text(95).check(Schema.isPattern(/^[a-f\d]{2}(?:[: -]?[a-f\d]{2}){31}$/i))),
  provider: Schema.Literals(["codex", "claude"]),
  profileId: Schema.String.check(
    Schema.isPattern(INSTANCE_ID),
    Schema.makeFilter((id) => id !== NATIVE_ID),
  ),
  projectIds: Schema.optionalKey(Schema.Array(Schema.String.check(Schema.isUUID())).check(Schema.isMaxLength(256))),
  image: Schema.optionalKey(text(512).check(Schema.isPattern(/^[a-z\d][a-z\d._:/-]*(?:@sha256:[a-f\d]{64})?$/i))),
  size: Schema.optionalKey(text(64).check(Schema.isPattern(/^[a-z\d][a-z\d._-]*$/i))),
  cpus: Schema.optionalKey(integer(1, 256)),
  memoryMb: Schema.optionalKey(integer(256, 1_048_576)),
  ttlMinutes: Schema.optionalKey(integer(5, 1440)),
  hourlyUsd: Schema.optionalKey(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))),
  command: Schema.optionalKey(text(1024).check(Schema.makeFilter(isAbsolute))),
  runSetup: Schema.optionalKey(Schema.Boolean),
  allowAutomation: Schema.optionalKey(Schema.Boolean),
});

const boatSizes = new Map([
  ["small", { cpus: 2, hourlyUsd: 0.018 }],
  ["default", { cpus: 4, hourlyUsd: 0.036 }],
  ["large", { cpus: 8, hourlyUsd: 0.072 }],
  ["xlarge", { cpus: 16, hourlyUsd: 0.2 }],
]);

const decodeList = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.Unknown).check(Schema.isMaxLength(64))),
);

// Managed pools may defer either part of the connection. Operator templates must be complete.
const managedTemplate = Schema.Struct({
  ...template.fields,
  gatewayUrl: Schema.Union([httpsOrigin, Schema.Literal("")]),
  provider: Schema.Union([template.fields.provider, Schema.Literal("")]),
  profileId: Schema.Union([template.fields.profileId, Schema.Literal("")]),
}).check(Schema.makeFilter((t) => !!t.provider === !!t.profileId && (!!t.gatewayUrl || !t.fingerprint)));

export const decodeManagedTemplate = Schema.decodeUnknownOption(managedTemplate, { onExcessProperty: "error" });
const decodeTemplate = Schema.decodeUnknownOption(template, { onExcessProperty: "error" });

export function resolveTemplate(input: typeof managedTemplate.Type, prefix: string, managed = false): PoolTemplate {
  const { driver, image = "", command = "", size = "" } = input;
  const boat = driver === "boat" ? boatSizes.get(size) : undefined;

  const automatic = managed && driver === "boat" && image === boatAutoImage;

  if (automatic && input.runSetup) throw new InvalidError("Turn off the setup script for automatic Boat workers.");

  if (driver === "boat" && (!boat || (!automatic && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(image))))
    throw new InvalidError(`${prefix} needs a saved Boat snapshot. Check the snapshot name and size.`);

  if (driver === "docker" && (!image || size))
    throw new InvalidError(`${prefix} needs a Docker image. Leave the size empty.`);

  if (input.runSetup && driver === "external")
    throw new InvalidError(`${prefix} only supports setup on Docker and Boat. Turn off setup.`);

  if ((driver === "external") !== Boolean(command) && !(managed && driver === "external"))
    throw new InvalidError(`${prefix} requires an absolute command path only for the external driver.`);

  const cpus = input.cpus ?? boat?.cpus ?? 2;
  const memoryMb = input.memoryMb ?? (boat ? boat.cpus * 2048 : 4096);

  if (boat && (cpus !== boat.cpus || memoryMb !== boat.cpus * 2048))
    throw new InvalidError(`${prefix} has different CPU or memory limits. Match them to the selected Boat size.`);

  return {
    id: input.id,
    driver,
    provider: input.provider,
    profileId: input.profileId,
    name: input.name.trim(),
    gatewayUrl: input.gatewayUrl && new URL(input.gatewayUrl).origin,
    fingerprint: (input.fingerprint ?? "").replaceAll(/[: -]/g, "").toLowerCase(),
    projectIds: [...new Set(input.projectIds?.map((id) => id.toLowerCase()))].sort(),
    command,
    image,
    size,
    cpus,
    memoryMb,
    ttlMinutes: input.ttlMinutes ?? 60,
    hourlyUsd: input.hourlyUsd ?? boat?.hourlyUsd ?? 0,
    ...(input.runSetup && { runSetup: true }),
    allowAutomation: input.allowAutomation ?? false,
  };
}

function readTemplates(path: string) {
  if (!isAbsolute(path)) throw new Error("CANOPY_WORKER_POOLS must be an absolute file path.");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);

  try {
    const stat = fstatSync(fd);

    if (!stat.isFile() || stat.size > 256 * 1024 || (process.platform !== "win32" && stat.mode & 0o022))
      throw new Error("Use a regular file up to 256 KiB without group or public write access.");

    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

/** Loading the operator's catalog never starts a driver or grants permission to use a pool. */
export function loadPoolTemplates(): PoolTemplate[] {
  const path = process.env["CANOPY_WORKER_POOLS"];

  if (!path) return [];
  const entries = Option.getOrUndefined(decodeList(readTemplates(path)));

  if (!entries) throw new Error("CANOPY_WORKER_POOLS must contain a JSON array of up to 64 templates.");
  const ids = new Set<string>();

  return entries.map((entry, index) => {
    // Schema errors may echo a misplaced credential or unknown key.
    const input = Option.getOrUndefined(decodeTemplate(entry));

    if (!input) throw new Error(`Invalid CANOPY_WORKER_POOLS entry ${index + 1}. Check field names and values.`);

    if (ids.has(input.id)) throw new Error(`Duplicate pool ID in CANOPY_WORKER_POOLS entry ${index + 1}.`);
    ids.add(input.id);

    return resolveTemplate(input, `CANOPY_WORKER_POOLS entry ${index + 1}`);
  });
}
