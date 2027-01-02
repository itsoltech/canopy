import { Schema } from "effect";
import { name, nonBlank, optional, ToolInputError } from "../tools-definition.ts";
import { validSignatureHeader } from "./http.ts";

const uuid = Schema.String.check(Schema.isUUID());
const ids = Schema.Array(uuid).check(Schema.isBetweenLength(1, 64));

const events = Schema.Array(
  Schema.Literals(["turn.completed", "turn.failed", "turn.interrupted", "interaction.created", "thread.archived"]),
).check(Schema.isBetweenLength(1, 5), Schema.isUnique());

const filters = Schema.Struct({
  projectIds: optional(ids),
  threadIds: optional(ids),
  createdByMcp: optional(Schema.Boolean).annotate({
    description: "True selects threads created through MCP. False selects other threads.",
  }),
  onlyMainThreads: optional(Schema.Boolean).annotate({ description: "Set true to exclude side threads." }),
  providers: optional(
    Schema.Array(Schema.Literals(["codex", "claude", "grok", "antigravity", "acp", "openai", "anthropic"])).check(
      Schema.isBetweenLength(1, 7),
    ),
  ),
}).annotate({
  description:
    "All specified filters must match. Within each list any entry can match. Omit filters to include every accessible thread.",
});

const url = nonBlank(4096).annotate({
  description: "Public HTTPS receiver. Canopy encrypts the URL and returns only its origin.",
});

const secret = nonBlank(4096).annotate({
  description: "Shared HMAC secret or bearer token. Canopy never returns a supplied value.",
});

const shared = {
  enabled: optional(Schema.Boolean),
  oneShot: optional(Schema.Boolean).annotate({
    description: "Disable after the first successful turn or archive notification. Questions and tests do not count.",
  }),
  filters: optional(filters),
  expiresAt: optional(Schema.NullOr(nonBlank(64))).annotate({
    description: "RFC 3339 timestamp with time zone. Pass null to clear.",
  }),
};

export const createInput = Schema.Struct({
  name,
  url,
  events,
  ...shared,
  authType: optional(Schema.Literals(["hmac_sha256", "bearer", "none"])),
  secret: optional(secret),
  signatureHeader: optional(nonBlank(100)).annotate({
    description: "HMAC header name. Defaults to X-Canopy-Signature.",
  }),
});

export const updateInput = Schema.Struct({
  authType: optional(Schema.Literals(["hmac_sha256", "bearer", "none"])),
  signatureHeader: optional(nonBlank(100)),
  webhookId: uuid,
  name: optional(name),
  url: optional(url),
  events: optional(events),
  ...shared,
  secret: optional(secret).annotate({
    description: "Replace the secret. Required when changing a bearer destination.",
  }),
});

export const byWebhook = Schema.Struct({ webhookId: uuid });

export type CreateInput = typeof createInput.Type;

export type UpdateInput = typeof updateInput.Type;

export function expiry(value: string | null | undefined) {
  if (!value) return null;
  const parsed = new Date(value);

  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) ||
    !Number.isFinite(parsed.getTime()) ||
    parsed.getUTCFullYear() < 1 ||
    parsed.getUTCFullYear() > 9999 ||
    new Date(value.slice(0, 10)).toISOString().slice(0, 10) !== value.slice(0, 10)
  )
    throw new ToolInputError("Use an RFC 3339 expiry with a time zone.");

  return parsed;
}

export function checkAuth(auth: NonNullable<CreateInput["authType"]>, secret?: string, header?: string) {
  if (header !== undefined && (auth !== "hmac_sha256" || !validSignatureHeader(header)))
    throw new ToolInputError("Use a dedicated signature header only with HMAC signing.");

  if (auth === "none" && secret !== undefined) throw new ToolInputError("Omit the secret for an unsigned webhook.");

  if (auth === "bearer" && secret !== undefined && !/^[\x21-\x7e]+$/.test(secret))
    throw new ToolInputError("Use a bearer token without spaces or control characters.");
}
