import { isHarness } from "@canopy/domain/harnesses";
import { MAX_ROLE_BYTES } from "@canopy/domain/project-agent-role-markdown";
import { PROJECT_AGENT_ROLE_SLUG } from "@canopy/domain/project-agent-role-slug";
import { Code, ConnectError } from "@connectrpc/connect";
import { createHash } from "node:crypto";
import { Result, Schema } from "effect";
import { UUID } from "./project-values.ts";
import type { ConfigRow } from "./persistence.ts";

export const ROLE_KIND = "project_role";
const digest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));

const binding = Schema.Struct({
  harness: Schema.String.check(Schema.makeFilter(isHarness)),
  profile: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,150}$/)),
  node: digest,
  clock: Schema.String.check(Schema.isPattern(/^(?:\d{1,16}\.\d{1,10}\.[a-f0-9]{64})?$/)),
});

export type RoleBinding = typeof binding.Type;

export const isRoleBinding = Schema.is(binding);

const document = Schema.Struct({
  revision: digest,
  hash: Schema.NullOr(digest),
  adopted: Schema.NullOr(digest),
  binding: Schema.NullOr(binding),
});

export type RoleDocumentValue = typeof document.Type;

const decodeDocument = Schema.decodeUnknownResult(document, { onExcessProperty: "error" });

export function isRoleValue(value: unknown): value is RoleDocumentValue {
  return Result.isSuccess(decodeDocument(value));
}

export function roleKey(id: string) {
  const [project = "", slug = "", ...rest] = id.split(":");

  return UUID.test(project) && PROJECT_AGENT_ROLE_SLUG.test(slug) && !rest.length ? { project, slug } : undefined;
}

export const roleDigest = (content: Uint8Array) => createHash("sha256").update(content).digest("hex");

/** A schema-1 role is one indivisible version. The public field contains no instructions or YAML. */
export function validateRoleItem(row: ConfigRow, plain: ReadonlyMap<string, string>) {
  if (row.schema_version !== 1) return;
  const value = row.fields["document"]?.value;
  const bytes = plain.get("document");
  const invalid = () => new ConnectError("Invalid shared project role", Code.InvalidArgument);

  if (
    !roleKey(row.global_id) ||
    row.identity ||
    row.deleted.value ||
    row.deleted.hlc ||
    Object.keys(row.fields).length !== 1 ||
    !isRoleValue(value) ||
    plain.size !== Number(value.hash !== null)
  )
    throw invalid();

  if (value.hash === null) {
    if (value.binding !== null || row.fields["document"]?.edited === false) throw invalid();

    return;
  }

  if (!bytes || bytes.length > Math.ceil(MAX_ROLE_BYTES / 3) * 4) throw invalid();
  const content = Buffer.from(bytes, "base64");

  if (content.length > MAX_ROLE_BYTES || content.toString("base64") !== bytes || roleDigest(content) !== value.hash)
    throw invalid();
}
