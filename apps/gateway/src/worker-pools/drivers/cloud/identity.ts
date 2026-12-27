import { generateIdentity } from "@canopy/transport/computer-identity";
import { Schema } from "effect";
import { randomBytes } from "node:crypto";
import { ed25519KeyPair } from "../../../core/ssh-keys.ts";
import { GatewayStore } from "../../../store/store.ts";
import type { PoolTemplate } from "../../driver.ts";
import type { PoolStore } from "../../store.ts";
import { poolJobId } from "../enrollment.ts";
import type { CloudProvider } from "./provider.ts";

const record = Schema.Struct({
  id: Schema.String,
  nonce: Schema.String,
  scope: Schema.optionalKey(Schema.String),
  server: Schema.optionalKey(Schema.String),
  host: Schema.optionalKey(Schema.String),
  privateKey: Schema.String,
  publicKey: Schema.String,
  proof: Schema.String,
  certificate: Schema.String,
  fingerprint: Schema.String,
  tlsKey: Schema.String,
});

const decode = Schema.decodeUnknownSync(Schema.fromJsonString(record), { onExcessProperty: "error" });

export type Allocation = typeof record.Type;

const pending = "vm-pending:";
const pinned = "vm-owned:";

// The resource moves with its original VM on a standby handoff. Keep the SSH and
// TLS keys in an authenticated envelope scoped to this owner and pool revision.
export function allocations(store: PoolStore, template: PoolTemplate) {
  const { owner, actions } = store;
  const { id, generation = "" } = template;

  if (!generation) throw new Error("Missing pool generation.");

  async function seal(value: Allocation) {
    const data = await actions.run(
      GatewayStore.use((s) => s.sealPoolTransport(owner, id, generation, JSON.stringify(value))),
    );

    return (value.server ? pinned : pending) + data;
  }

  return {
    seal,
    pending: (resource: string) => resource.startsWith(pending),
    async open(resource: string) {
      const prefix = resource.startsWith(pinned) ? pinned : pending;

      if (!resource.startsWith(prefix)) throw new Error("Unknown VM allocation.");

      const text = await actions.run(
        GatewayStore.use((s) => s.openPoolTransport(owner, id, generation, resource.slice(prefix.length))),
      );

      const value = decode(text);

      if (Boolean(value.server) !== (prefix === pinned)) throw new Error("Invalid VM identity.");

      return value;
    },
    async reserve(job: string, api: Pick<CloudProvider, "scope">) {
      const scope = await api.scope?.();
      const keys = ed25519KeyPair("");
      const tls = await generateIdentity();

      return seal({
        id: poolJobId(job),
        nonce: randomBytes(16).toString("hex"),
        ...(scope && { scope }),
        privateKey: keys.private,
        publicKey: keys.public.trim(),
        proof: randomBytes(32).toString("hex"),
        certificate: tls.certificate,
        fingerprint: tls.fingerprint,
        tlsKey: tls.privateKey,
      });
    },
  };
}
