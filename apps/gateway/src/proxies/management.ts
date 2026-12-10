import { create } from "@bufbuild/protobuf";
import { createHash } from "node:crypto";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { ui } from "@canopy/contracts";
import { redactCredentials } from "@canopy/domain";
import { codexQuotaAccountIdentity } from "@canopy/domain/provider-usage";
import { Option, Schema } from "effect";
import { ModelObservations, QuotaObservation, proxyObservations } from "./management-observations.ts";
import { PlanFields, proxyAccountPlan } from "./management-plan.ts";
import { readClaudeProxyUsage } from "./management-live-usage.ts";

/** Upper bounds for an untrusted management response (docs/proxies.md, "Konta upstream"). */
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_ACCOUNTS = 200;
const TIMEOUT_MS = 10_000;

const Text = Schema.optional(Schema.NullOr(Schema.String));
const Flag = Schema.optional(Schema.NullOr(Schema.Boolean));
const Count = Schema.optional(Schema.NullOr(Schema.Number));

/** The fields Canopy reads from CLIProxyAPI `GET /v0/management/auth-files` (v8.0.x); the rest is ignored. */
const AuthFile = Schema.Struct({
  ...PlanFields.fields,
  id: Text,
  auth_index: Text,
  name: Text,
  provider: Text,
  type: Text,
  label: Text,
  email: Text,
  account: Text,
  account_type: Text,
  status: Text,
  status_message: Text,
  disabled: Flag,
  unavailable: Flag,
  requires_sign_in: Flag,
  quota_blocked: Flag,
  next_retry_after: Text,
  success: Count,
  failed: Count,
  quota: Schema.optional(Schema.NullOr(QuotaObservation)),
  model_quotas: Schema.optional(Schema.NullOr(ModelObservations)),
  refresh_error: Schema.optional(Schema.NullOr(Schema.Struct({ message: Text }))),
});

type AuthFile = typeof AuthFile.Type;

const Listing = Schema.Struct({ files: Schema.Array(Schema.Unknown) });
const decodeFile = Schema.decodeUnknownOption(AuthFile);
const decodeListing = Schema.decodeUnknownOption(Listing);
const decodeCodexClaims = Schema.decodeUnknownOption(Schema.Struct({ chatgpt_account_id: Text }));

export type Redact = (text: string) => string;

/**
 * Removes the exact secrets this read knows (management key, proxy secret) and their usual encodings. A proxy that
 * echoes a key in an account field must not hand it to clients: patterns alone cannot recognise an opaque key.
 */
export function secretRedactor(secrets: readonly string[]): Redact {
  const forms = [
    ...new Set(
      secrets
        .filter((secret) => secret.length >= 4)
        .flatMap((secret) => {
          const base64 = Buffer.from(secret, "utf8").toString("base64");

          return [
            secret,
            encodeURIComponent(secret),
            base64,
            base64.replace(/=+$/, ""),
            Buffer.from(secret, "utf8").toString("base64url"),
          ];
        }),
    ),
  ].sort((a, b) => b.length - a.length);

  return (text) => forms.reduce((value, form) => value.split(form).join("[redacted]"), text);
}

/** Plain text only: known secrets, control characters, markup and credentials removed, then length capped. */
export function plainText(value: string | null | undefined, max: number, redact: Redact = (text) => text): string {
  const text = redact(
    redactCredentials(
      redact(value ?? "")
        // oxlint-disable-next-line no-control-regex -- strips control characters from untrusted text
        .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
        .replace(/<[^>]{0,200}>/g, " ")
        .replace(/[<>]/g, "")
        .replace(/\s+/g, " ")
        .trim(),
    ),
  );

  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const time = (value: string | number | null | undefined) => {
  const date = value === null || value === undefined || value === "" ? undefined : new Date(value);

  return date && Number.isFinite(date.getTime()) && date.getTime() > 0 && date.getFullYear() < 9999 ? date : undefined;
};

function status(file: AuthFile, retry: Date | undefined, now: number) {
  if (file.disabled || file.status === "disabled") return "disabled";

  if (file.requires_sign_in) return "sign_in";

  if (file.quota_blocked || (file.unavailable && retry && retry.getTime() > now)) return "cooling_down";

  return file.status === "error" || file.unavailable ? "error" : "active";
}

const count = (value: number | null | undefined) => BigInt(Number.isSafeInteger(value) && value! > 0 ? value! : 0);

function codexQuotaAccountKey(provider: string, file: AuthFile, redact: Redact) {
  if (provider !== "codex" || file.account_type !== "oauth" || !file.email) return "";
  const workspace = Option.getOrUndefined(decodeCodexClaims(file.id_token))?.chatgpt_account_id;
  const identity = workspace && codexQuotaAccountIdentity(workspace, file.email);

  return identity && redact(identity) === identity ? createHash("sha256").update(identity).digest("hex") : "";
}

/** One auth file as a typed, sanitized account; the provider name keeps only a short lower-case token. */
export function proxyAccount(file: AuthFile, now = Date.now(), redact: Redact = (text) => text): ui.ProxyAccount {
  const retry = time(file.next_retry_after);
  const raw = (file.provider || file.type || "").toLowerCase();
  const provider = redact(raw) === raw ? raw : "";
  // CLIProxyAPI Auth.ID survives restarts and token refreshes; EnsureIndex is the stable fallback.
  // Hash rather than expose the raw identity (which may include an auth file path).
  const identity = file.id || file.auth_index;

  const planKey =
    identity && provider ? createHash("sha256").update(provider).update("\0").update(identity).digest("hex") : "";

  const { signals, windows } = proxyObservations(file.quota, file.model_quotas, now);

  return create(ui.ProxyAccountSchema, {
    id: plainText(file.auth_index || file.id || file.name, 120, redact),
    provider: /^[a-z0-9_-]{1,32}$/.test(provider) ? provider : "other",
    // For API-key credentials CLIProxyAPI puts the key itself in `account`; it is never a label.
    label: plainText(
      file.email || (file.account_type === "api_key" ? "" : file.account) || file.label || file.name,
      120,
      redact,
    ),
    status: status(file, retry, now),
    detail: plainText(file.refresh_error?.message || file.status_message, 160, redact),
    retryAt: retry && retry.getTime() > now ? timestampFromDate(retry) : undefined,
    windows,
    plan: proxyAccountPlan(provider, file, signals, redact),
    detectedPlan: proxyAccountPlan(provider, file, signals, redact),
    planKey,
    codexQuotaAccountKey: codexQuotaAccountKey(provider, file, redact),
    successCount: count(file.success),
    failureCount: count(file.failed),
  });
}

/** The readable entries of an auth-files listing, capped; entries that do not decode are skipped. */
export function proxyAccountsOf(files: readonly unknown[], now = Date.now(), redact: Redact = (text) => text) {
  return files
    .flatMap((value) => Option.toArray(decodeFile(value)))
    .slice(0, MAX_ACCOUNTS)
    .map((file) => proxyAccount(file, now, redact));
}

/** OAuth usage is read through the proxy: Canopy sends a token placeholder, never downloads account tokens. */
async function accountsWithUsage(
  files: readonly unknown[],
  root: string,
  key: string,
  secrets: readonly string[],
  signal: AbortSignal,
  now: number,
) {
  const redact = secretRedactor([key, ...secrets]);
  const decoded = files.flatMap((value) => Option.toArray(decodeFile(value))).slice(0, MAX_ACCOUNTS);
  const accounts = decoded.map((file) => proxyAccount(file, now, redact));
  let cursor = 0;

  const read = async () => {
    while (cursor < decoded.length && !signal.aborted) {
      const index = cursor++;
      const file = decoded[index]!;
      const account = accounts[index]!;

      if (
        account.provider !== "claude" ||
        file.account_type !== "oauth" ||
        !file.auth_index ||
        file.auth_index.length > 120 ||
        redact(file.auth_index) !== file.auth_index ||
        account.status === "disabled" ||
        account.status === "sign_in"
      )
        continue;

      const windows = await readClaudeProxyUsage(root, key, file.auth_index, signal, now);

      if (windows) account.windows = windows;
    }
  };

  await Promise.all(Array.from({ length: Math.min(4, decoded.length) }, read));

  return accounts;
}

/** At most `max` bytes of a body; the rest is cancelled unread. `overflow` marks a body that was longer. */
async function readBounded(response: Response, max: number): Promise<{ bytes: Buffer; overflow: boolean }> {
  const reader = response.body?.getReader();

  if (!reader) return { bytes: Buffer.alloc(0), overflow: false };
  const chunks: Uint8Array[] = [];
  let size = 0;

  for (;;) {
    const { done, value } = await reader.read();

    if (done) return { bytes: Buffer.concat(chunks), overflow: false };

    if (size + value.byteLength > max) {
      chunks.push(value.subarray(0, max - size));
      // The byte limit or HTTP status is already known; the body may have closed.
      await reader.cancel().catch(() => {});

      return { bytes: Buffer.concat(chunks), overflow: true };
    }

    size += value.byteLength;
    chunks.push(value);
  }
}

/** A larger body than `MAX_BYTES` is rejected rather than parsed partially. */
async function boundedListing(response: Response) {
  const body = await readBounded(response, MAX_BYTES);

  if (body.overflow) return Option.none();

  try {
    return decodeListing(JSON.parse(body.bytes.toString("utf8")));
  } catch {
    // A malformed account listing is unavailable to the proxy status view.
    return Option.none();
  }
}

/**
 * Lists a CLIProxyAPI proxy's upstream accounts with its management key. The key goes only in this request's
 * header; redirects are refused so it cannot reach another host. Response bodies never leave as text.
 */
export async function readProxyAccounts(
  proxyId: string,
  root: string,
  key: string,
  secrets: readonly string[] = [],
  clock: () => Date = () => new Date(),
): Promise<ui.ProxyAccounts> {
  const result = (state: string, accounts: ui.ProxyAccount[] = [], total = accounts.length) =>
    create(ui.ProxyAccountsSchema, { proxyId, state, accounts, total, checkedAt: timestampFromDate(clock()) });

  if (!key) return result("no_key");

  try {
    const signal = AbortSignal.timeout(TIMEOUT_MS);

    const response = await fetch(`${root}/v0/management/auth-files`, {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal,
      redirect: "error",
    });

    if (!response.ok) {
      // Only a short prefix of an error body is read; the rest is never buffered.
      const forbidden = response.status === 403 ? (await readBounded(response, 512)).bytes.toString("utf8") : "";
      // The byte limit or HTTP status is already known; the body may have closed.
      await response.body?.cancel().catch(() => {});

      if (response.status === 401) return result("unauthorized");

      if (response.status === 403)
        return result(/remote management disabled/i.test(forbidden) ? "remote_disabled" : "unauthorized");

      return result("unavailable");
    }

    const listing = await boundedListing(response);

    if (Option.isNone(listing)) return result("invalid_response");

    return result(
      "ok",
      await accountsWithUsage(listing.value.files, root, key, secrets, signal, clock().getTime()),
      listing.value.files.length,
    );
  } catch {
    return result("unreachable");
  }
}
