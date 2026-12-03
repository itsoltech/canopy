import {
  contextData,
  encryptSecret,
  envelopeHeader,
  envelopeKeyId,
  loadSecretsKey,
  openLegacy,
  openV2,
  sealV2,
  SECRETS_KEY_ID,
  SECRETS_KEY_ID_PATTERN,
  SecretEnvelopeError,
  type SecretContext,
} from "@canopy/db/secrets";

type Env = Readonly<Record<string, string | undefined>>;

const KEYS_FORMAT =
  "CANOPY_SECRETS_KEYS lists ID:BASE64 entries separated by commas or spaces; an ID has up to 64 lowercase letters, digits, '.', '_' or '-'";

function attempt(open: () => string): string | undefined {
  try {
    return open();
  } catch {
    return undefined;
  }
}

/**
 * Keys of the secrets at rest (docs/secrets.md, "Koperta i rotacja klucza").
 *
 * `root` is CANOPY_SECRETS_KEY: it opens v1 envelopes (key ID `env-v1`) and stays the key of every keyed digest,
 * so it never rotates. CANOPY_SECRETS_KEYS adds encryption keys by ID; CANOPY_SECRETS_ACTIVE_KEY_ID picks the one
 * that seals new values as v2 envelopes bound to their row. Without an active key, sealing writes v1 as before.
 */
export class SecretsKeyRing {
  readonly root: Buffer;
  readonly activeKeyId: string;
  readonly #keys: ReadonlyMap<string, Buffer>;

  constructor(root: Buffer, keys: ReadonlyMap<string, Buffer> = new Map(), activeKeyId?: string) {
    if (root.length !== 32) throw new Error("CANOPY_SECRETS_KEY must decode to exactly 32 bytes");

    for (const [id, key] of keys)
      if (!SECRETS_KEY_ID_PATTERN.test(id) || id === SECRETS_KEY_ID || key.length !== 32) throw new Error(KEYS_FORMAT);

    if (activeKeyId !== undefined && !keys.has(activeKeyId))
      throw new Error("CANOPY_SECRETS_ACTIVE_KEY_ID must name a key listed in CANOPY_SECRETS_KEYS");
    this.root = root;
    this.#keys = keys;
    this.activeKeyId = activeKeyId ?? SECRETS_KEY_ID;
  }

  /** A bare CANOPY_SECRETS_KEY is a ring without extra keys: v1 in, v1 out. */
  static from(key: Buffer | SecretsKeyRing): SecretsKeyRing {
    return key instanceof SecretsKeyRing ? key : new SecretsKeyRing(key);
  }

  /** IDs from CANOPY_SECRETS_KEYS, without the implicit `env-v1`. */
  get keyIds(): readonly string[] {
    return [...this.#keys.keys()];
  }

  /** Seals with the active key and binds the envelope to `context`; v1 while no active key is set. */
  seal(plaintext: string, context: SecretContext): Buffer {
    const key = this.#keys.get(this.activeKeyId);

    return key ? sealV2(this.activeKeyId, key, plaintext, context) : encryptSecret(this.root, plaintext);
  }

  /** Opens a v1 envelope or a v2 envelope sealed for `context` with any configured key. */
  open(envelope: Uint8Array, context: SecretContext): string {
    const bytes = Buffer.from(envelope);
    const data = contextData(context);
    const header = envelopeHeader(bytes);
    const where = `${context.table}.${context.column}`;

    if (!header) {
      const legacy = attempt(() => openLegacy(this.root, bytes));

      if (legacy === undefined)
        throw new SecretEnvelopeError(`A secret in ${where} does not open with CANOPY_SECRETS_KEY`);

      return legacy;
    }

    const key = this.#keys.get(header.keyId);

    // A v1 envelope starts with the v2 prefix once in 2^64 values; v2 bytes never authenticate as v1.
    const opened =
      (key && attempt(() => openV2(key, header, bytes, data))) ?? attempt(() => openLegacy(this.root, bytes));

    if (opened !== undefined) return opened;

    throw new SecretEnvelopeError(
      key
        ? `A secret in ${where} failed authentication: it was altered or sealed for another row, column or table`
        : `A secret in ${where} uses key ID "${header.keyId}". Add that key to CANOPY_SECRETS_KEYS.`,
    );
  }

  /** Whether `envelope` is already sealed with the active key (v1 counts while no active key is set). */
  isCurrent(envelope: Uint8Array): boolean {
    return envelopeKeyId(envelope) === this.activeKeyId;
  }
}

function parseKeys(raw: string | undefined): Map<string, Buffer> {
  const keys = new Map<string, Buffer>();

  for (const entry of (raw ?? "").split(/[\s,]+/).filter(Boolean)) {
    const separator = entry.indexOf(":");
    const id = entry.slice(0, Math.max(separator, 0));

    // Never echo the entry itself: without a separator it is a bare key.
    if (!SECRETS_KEY_ID_PATTERN.test(id) || id === SECRETS_KEY_ID) throw new Error(KEYS_FORMAT);

    if (keys.has(id)) throw new Error(`CANOPY_SECRETS_KEYS lists key ID "${id}" more than once`);
    const key = Buffer.from(entry.slice(separator + 1), "base64");

    if (key.length !== 32) throw new Error(`CANOPY_SECRETS_KEYS key "${id}" must decode to exactly 32 bytes`);
    keys.set(id, key);
  }

  return keys;
}

/** The gateway's key ring. With only CANOPY_SECRETS_KEY set it reads and writes exactly as before. */
export function loadSecretsKeyRing(env: Env): SecretsKeyRing {
  const root = loadSecretsKey(env);
  const keys = parseKeys(env["CANOPY_SECRETS_KEYS"]);
  const active = env["CANOPY_SECRETS_ACTIVE_KEY_ID"]?.trim() || undefined;

  return new SecretsKeyRing(root, keys, active);
}
