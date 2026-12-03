import { createPublicKey, verify } from "node:crypto";

/** Publisher SPKI PEM keys shipped with the updater. Keep both keys pinned during rotation. */
export const PUBLISHER_MANIFEST_KEYS: ReadonlyMap<string, string> = new Map();

export function manifestSigningBytes(manifest: Uint8Array): Buffer {
  return Buffer.concat([Buffer.from("canopy-release-manifest-v1\n"), manifest]);
}

interface SignatureEnvelope {
  schema: 1;
  key_id: string;
  algorithm: "ed25519";
  signature: string;
}

function isSignatureEnvelope(value: unknown): value is SignatureEnvelope {
  return (
    !!value &&
    typeof value === "object" &&
    "schema" in value &&
    value.schema === 1 &&
    "algorithm" in value &&
    value.algorithm === "ed25519" &&
    "key_id" in value &&
    typeof value.key_id === "string" &&
    /^[A-Za-z0-9._-]{1,128}$/.test(value.key_id) &&
    "signature" in value &&
    typeof value.signature === "string"
  );
}

export function verifyManifestSignature(
  manifest: Uint8Array,
  envelope: string,
  keys: ReadonlyMap<string, string>,
): void {
  let value: unknown;

  try {
    value = JSON.parse(envelope);
  } catch {
    throw new Error("Invalid release manifest signature envelope");
  }

  if (!isSignatureEnvelope(value)) throw new Error("Invalid release manifest signature envelope");

  const pem = keys.get(value.key_id);

  if (!pem) throw new Error("Unknown release manifest signing key");
  const key = createPublicKey(pem);

  if (key.asymmetricKeyType !== "ed25519") throw new Error("Expected an Ed25519 publisher key");

  const signature = Buffer.from(value.signature, "base64");

  if (
    signature.length !== 64 ||
    signature.toString("base64") !== value.signature ||
    !verify(null, manifestSigningBytes(manifest), key, signature)
  )
    throw new Error("Invalid release manifest signature");
}
