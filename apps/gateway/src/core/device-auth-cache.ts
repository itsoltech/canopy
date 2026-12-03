import { RevocationEpochs, type RevocationCheck } from "../revocation-epochs.ts";

export type DeviceIdentity = { deviceId: string; userId: string; clientKind: string };

/** Short enough that `last_seen_at` stays within its one-minute write granularity plus this delay. */
const TTL_MS = 15_000;
const MAX_ENTRIES = 1024;

/**
 * Recently verified device tokens, keyed by the token's SHA-256 (never the token). Revocation drops a
 * device's entries synchronously and fails database reads that began before it, so neither a cached nor a
 * racing read can admit a revoked device after `forget` returns.
 */
export class DeviceAuthCache {
  readonly #entries = new Map<string, { identity: DeviceIdentity; expires: number }>();
  readonly #epochs = new RevocationEpochs();
  #closed = false;

  constructor(readonly now: () => number = Date.now) {}

  get(hash: string): DeviceIdentity | undefined {
    const entry = this.#entries.get(hash);

    if (!entry) return undefined;

    if (entry.expires > this.now()) return entry.identity;
    this.#entries.delete(hash);

    return undefined;
  }

  /** Begin before reading the database; pass the check to `admit` synchronously after the read. */
  begin(): RevocationCheck {
    return this.#epochs.begin();
  }

  /** False when the device was revoked while the read was in flight. Otherwise caches the identity. */
  admit(hash: string, identity: DeviceIdentity, check: RevocationCheck): boolean {
    if (check.revoked(identity.deviceId)) return false;

    if (this.#closed) return true;
    this.#entries.delete(hash);

    if (this.#entries.size >= MAX_ENTRIES) {
      const [oldest] = this.#entries.keys();

      if (oldest !== undefined) this.#entries.delete(oldest);
    }

    this.#entries.set(hash, { identity, expires: this.now() + TTL_MS });

    return true;
  }

  /** Drops the device's entries and fails reads already in flight for it. */
  forget(deviceId: string) {
    this.#epochs.revoke(deviceId);

    for (const [hash, entry] of this.#entries) if (entry.identity.deviceId === deviceId) this.#entries.delete(hash);
  }

  /** Drops every entry and fails every read in flight, e.g. after the device table changed outside `revoke`. */
  reset() {
    this.#epochs.revokeAll();
    this.#entries.clear();
  }

  /** Resets and stops caching: every later request reads the database. */
  close() {
    this.#closed = true;
    this.reset();
  }
}
