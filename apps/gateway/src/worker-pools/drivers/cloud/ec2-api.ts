import { AwsClient } from "aws4fetch";
import { Schema } from "effect";
import { XMLParser } from "fast-xml-parser";
import type { CloudJob, CloudOptions } from "./provider.ts";

type Fields = Record<string, string>;

export type Send = (request: Request) => Promise<Response>;

const parser = new XMLParser({
  parseTagValue: false,
  processEntities: false,
  trimValues: false,
  isArray: (name) => name === "item",
});

const document = Schema.Record(Schema.String, Schema.Unknown);
const complete = Schema.Struct({ nextToken: Schema.optional(Schema.Literal("")) });

const caller = Schema.Struct({
  GetCallerIdentityResult: Schema.Struct({ Account: Schema.String.check(Schema.isPattern(/^\d{12}$/)) }),
});

async function read(response: Response) {
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error("AWS request failed.");
  }

  const chunks: Uint8Array[] = [];
  let size = 0;

  for await (const chunk of response.body) {
    size += chunk.length;

    if (size > 2 * 1024 * 1024) throw new Error("AWS response too large.");
    chunks.push(chunk);
  }

  const xml = Buffer.concat(chunks).toString("utf8");

  if (xml.includes("<!DOCTYPE")) throw new Error("Unexpected AWS response.");

  return Schema.decodeUnknownSync(document)(parser.parse(xml, true));
}

export function aws({ access, template, signal }: CloudOptions, send: Send) {
  const region = access.settings["region"] || "eu-central-1";
  const { accessKeyId, secretAccessKey, sessionToken } = access.credentials;

  if (
    access.infrastructure !== "ec2" ||
    template.image !== "canopy:auto" ||
    !/^(?:af|ap|ca|eu|il|me|mx|sa|us)-[a-z]+-[1-9]\d?$/.test(region) ||
    !accessKeyId ||
    !/^[A-Za-z0-9]+$/.test(accessKeyId) ||
    !secretAccessKey
  )
    throw new Error("Check the AWS region and access keys for the EC2 pool.");

  const client = new AwsClient({
    accessKeyId,
    secretAccessKey,
    ...(sessionToken && { sessionToken }),
    region,
    retries: 0,
  });

  async function query<T>(action: string, fields: Fields, schema: Schema.Decoder<T>): Promise<T> {
    const sts = action === "GetCallerIdentity";
    const service = sts ? "sts" : "ec2";
    const timeout = AbortSignal.timeout(12_000);
    const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;

    try {
      // Sign only. A timeout may leave a running instance even if the request failed locally.
      const request = await client.sign(`https://${service}.${region}.amazonaws.com/`, {
        method: "POST",
        aws: { service },
        redirect: "error",
        credentials: "omit",
        signal: deadline,
        headers: { "Content-Type": "application/x-www-form-urlencoded; charset=utf-8" },
        body: new URLSearchParams({ Action: action, Version: sts ? "2011-06-15" : "2016-11-15", ...fields }).toString(),
      });

      deadline.throwIfAborted();
      const result = (await read(await send(request)))[action + "Response"];
      // Every lookup has a narrow filter. Truncation must never prove uniqueness or absence.
      Schema.decodeUnknownSync(complete)(result);

      return Schema.decodeUnknownSync(schema)(result);
    } catch {
      // Fetch errors, response XML and decoder errors can all include sensitive data.
      throw new Error(deadline.aborted ? "AWS request timed out." : `AWS ${action} failed. Check access and region.`);
    }
  }

  async function identify(job?: CloudJob) {
    const account = (await query("GetCallerIdentity", {}, caller)).GetCallerIdentityResult.Account;
    const scope = `${account}:${region}`;

    if (job && job.scope !== scope) throw new Error("The EC2 account or region has changed.");

    return { account, scope, query };
  }

  return identify;
}

export type Account = Awaited<ReturnType<ReturnType<typeof aws>>>;

export type Allocation = Account & { job: CloudJob; labels: Fields };

export function list<S extends Schema.Top>(item: S) {
  return Schema.Union([Schema.Literal(""), Schema.Struct({ item: Schema.Array(item) })]);
}

export function rows<T>(set: "" | { readonly item: readonly T[] }): readonly T[] {
  return set === "" ? [] : set.item;
}

export function one<T>(values: readonly T[]): T {
  const value = values[0];

  if (values.length !== 1 || !value) throw new Error("Expected a single EC2 resource.");

  return value;
}

export function filters(fields: Fields) {
  const result: Fields = {};

  for (const [index, [name, value]] of Object.entries(fields).entries()) {
    result[`Filter.${index + 1}.Name`] = name;
    result[`Filter.${index + 1}.Value.1`] = value;
  }

  return result;
}

export const tagSet = list(Schema.Struct({ key: Schema.String, value: Schema.optional(Schema.String) }));

export function checkTags(tags: typeof tagSet.Type | undefined, labels: Fields) {
  for (const [name, expected] of Object.entries(labels)) {
    const matches = rows(tags ?? "").filter((tag) => tag.key === name);

    if (matches.length !== 1 || matches[0]?.value !== expected)
      throw new Error("Canopy couldn’t verify the EC2 ownership tags.");
  }
}

export function tags(labels: Fields, ...resources: string[]) {
  const result: Fields = {};

  for (const [index, resource] of resources.entries()) {
    const prefix = `TagSpecification.${index + 1}`;
    result[prefix + ".ResourceType"] = resource;

    for (const [i, [key, value]] of Object.entries(labels).entries()) {
      result[`${prefix}.Tag.${i + 1}.Key`] = key;
      result[`${prefix}.Tag.${i + 1}.Value`] = value;
    }
  }

  return result;
}
