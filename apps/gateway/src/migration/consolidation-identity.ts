import { createHash, createPrivateKey, X509Certificate } from "node:crypto";
import { Effect } from "effect";
import { decryptSecret } from "@canopy/db/secrets";
import type { Database } from "@canopy/consolidation/catalog";
import { certificateIdentity } from "@canopy/transport/computer-identity";
import { consolidationError, type ConsolidationInput } from "@canopy/consolidation/types";

export function verifyProjectionIdentity(source: Database, input: ConsolidationInput, apply: boolean) {
  return Effect.gen(function* () {
    const { ownerUserId, nodeId } = input.source;

    const [identity] = yield* source<{ node_id: string; certificate: string }>`
      SELECT i.node_id,i.certificate FROM computer_identity i
      JOIN users u ON u.id=i.owner_user_id AND u.disabled_at IS NULL
      WHERE i.owner_user_id=${ownerUserId} AND i.node_id=${nodeId}
        AND (SELECT count(*) FROM computer_identity)=1`;

    yield* Effect.try({
      try: () => {
        if (!identity || certificateIdentity(identity.certificate).nodeId !== nodeId) throw new Error();
      },
      catch: () => consolidationError("The staged owner or linked computer identity does not match."),
    });

    if (apply) {
      const [fence] = yield* source<{ drained: boolean }>`SELECT EXISTS (
        SELECT 1 FROM gateway_relocation_fence WHERE singleton AND operation_id=${input.operationId}
          AND state='drained') AS drained`;

      if (!fence?.drained)
        return yield* Effect.fail(
          consolidationError("The staged projection does not contain the drained source fence for this operation."),
        );
    }
  });
}

export function inspectIdentity(sql: Database, owner: string, key: Buffer) {
  return Effect.gen(function* () {
    const [identity] = yield* sql<{ node_id: string; name: string; certificate: string; private_key: Uint8Array }>`
      SELECT i.node_id,i.name,i.certificate,i.private_key FROM computer_identity i
      JOIN users u ON u.id=i.owner_user_id AND u.disabled_at IS NULL WHERE i.owner_user_id=${owner}`;

    return yield* Effect.try({
      try: () => {
        if (!identity) throw new Error();
        const cert = new X509Certificate(identity.certificate);
        const privateKey = createPrivateKey(decryptSecret(key, identity.private_key));

        const expected = createHash("sha256")
          .update(cert.publicKey.export({ type: "spki", format: "der" }))
          .digest("hex");

        if (!cert.checkPrivateKey(privateKey) || expected !== identity.node_id) throw new Error();

        return { node_id: identity.node_id, name: identity.name };
      },
      catch: () =>
        consolidationError("The selected owner, linked computer identity, or encryption key does not match."),
    });
  });
}
