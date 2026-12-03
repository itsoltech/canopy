import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Envelopes for secrets at rest (docs/secrets.md, "Koperta i rotacja klucza"), AES-256-GCM.
 *
 * - v1 (key ID `env-v1`): iv (12) | tag (16) | ciphertext under CANOPY_SECRETS_KEY, without associated data.
 * - v2: header | iv (12) | tag (16) | ciphertext. The header is "\0CNPYSE", the version byte 2, the key ID length
 *   and the key ID. The associated data is the header plus the row context, so a v2 envelope opens only in the
 *   table, column and row it was sealed for. Keys and v2 sealing live in secrets-key-ring.ts.
 */
export const SECRETS_KEY_ID = "env-v1";

/** IDs of the keys in CANOPY_SECRETS_KEYS: short, printable and safe to name in errors. */
export const SECRETS_KEY_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

const PREFIX = Buffer.from([0x00, 0x43, 0x4e, 0x50, 0x59, 0x53, 0x45, 0x02]);
const IV_BYTES = 12;
const TAG_BYTES = 16;
const CONTEXT_LABEL = "canopy/secret-envelope/v2";

/** Where a sealed value belongs. Every part is authenticated, so a moved envelope fails to open. */
export interface SecretContext {
  readonly table: string;
  readonly column: string;
  /** The row's immutable identity: the primary key, with one entry per key column. */
  readonly rowId: readonly string[];
  readonly ownerUserId?: string;
}

/** A secret that does not open. The message names the column or key ID, never a key or a value. */
export class SecretEnvelopeError extends Error {
  override readonly name = "SecretEnvelopeError";
}

export function loadSecretsKey(env: Readonly<Record<string, string | undefined>>): Buffer {
  const raw = env["CANOPY_SECRETS_KEY"];

  if (!raw) throw new Error("CANOPY_SECRETS_KEY is not set (32 random bytes, base64): openssl rand -base64 32");
  const key = Buffer.from(raw, "base64");

  if (key.length !== 32) throw new Error("CANOPY_SECRETS_KEY must decode to exactly 32 bytes");

  return key;
}

/** A v1 envelope under CANOPY_SECRETS_KEY, for columns that do not use the key ring yet. */
export function encryptSecret(key: Buffer, plaintext: string): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);

  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}

/** Opens a v1 envelope. A v2 envelope needs SecretsKeyRing.open with its row context. */
export function decryptSecret(key: Buffer, envelope: Uint8Array): string {
  const bytes = Buffer.from(envelope);
  const header = envelopeHeader(bytes);

  if (!header) return openLegacy(key, bytes);

  try {
    return openLegacy(key, bytes);
  } catch {
    throw new SecretEnvelopeError(`This secret uses key ID "${header.keyId}"; open it through the key ring`);
  }
}

export function openLegacy(key: Buffer, bytes: Buffer): string {
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, IV_BYTES));
  decipher.setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));

  return Buffer.concat([decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
}

export interface EnvelopeHeader {
  readonly keyId: string;
  readonly bytes: Buffer;
}

/** The v2 header, or undefined for a v1 envelope. */
export function envelopeHeader(bytes: Buffer): EnvelopeHeader | undefined {
  if (bytes.length < PREFIX.length + 2 + IV_BYTES + TAG_BYTES) return undefined;

  if (!bytes.subarray(0, PREFIX.length).equals(PREFIX)) return undefined;
  const end = PREFIX.length + 1 + bytes[PREFIX.length]!;

  if (bytes.length < end + IV_BYTES + TAG_BYTES) return undefined;
  const keyId = bytes.subarray(PREFIX.length + 1, end).toString("latin1");

  return SECRETS_KEY_ID_PATTERN.test(keyId) ? { keyId, bytes: bytes.subarray(0, end) } : undefined;
}

/** The key ID an envelope was sealed with: `env-v1` for v1 envelopes. */
export function envelopeKeyId(envelope: Uint8Array): string {
  return envelopeHeader(Buffer.from(envelope))?.keyId ?? SECRETS_KEY_ID;
}

/** Canonical associated data of a row context. Rejects an empty part instead of sealing without a binding. */
export function contextData(context: SecretContext): Buffer {
  const row = context.rowId;

  if (!context.table || !context.column || !row.length || row.some((part) => !part) || context.ownerUserId === "")
    throw new SecretEnvelopeError("A sealed secret needs its table, column and row identity");

  return Buffer.from(
    JSON.stringify([CONTEXT_LABEL, context.table, context.column, [...row], context.ownerUserId ?? null]),
    "utf8",
  );
}

export function sealV2(keyId: string, key: Buffer, plaintext: string, context: SecretContext): Buffer {
  if (!SECRETS_KEY_ID_PATTERN.test(keyId) || keyId === SECRETS_KEY_ID)
    throw new SecretEnvelopeError("A v2 envelope needs a key ID from CANOPY_SECRETS_KEYS");
  const header = Buffer.concat([PREFIX, Buffer.from([keyId.length]), Buffer.from(keyId, "latin1")]);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.concat([header, contextData(context)]));
  const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);

  return Buffer.concat([header, iv, cipher.getAuthTag(), data]);
}

export function openV2(key: Buffer, header: EnvelopeHeader, bytes: Buffer, context: Buffer): string {
  const body = bytes.subarray(header.bytes.length);
  const decipher = createDecipheriv("aes-256-gcm", key, body.subarray(0, IV_BYTES));
  decipher.setAAD(Buffer.concat([header.bytes, context]));
  decipher.setAuthTag(body.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));

  return Buffer.concat([decipher.update(body.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
}
