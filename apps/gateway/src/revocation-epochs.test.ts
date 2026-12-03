import { expect, test } from "bun:test";
import { RevocationEpochs } from "./revocation-epochs.ts";

test("a check held open across many revocations keeps bounded history and still rejects every revoked key", () => {
  const epochs = new RevocationEpochs(4);
  const stalled = epochs.begin();
  const revoked = Array.from({ length: 10 }, (_, i) => `worker-${i}`);

  for (const [index, key] of revoked.entries()) {
    epochs.revoke(key);
    expect(epochs.retained).toBeLessThanOrEqual(4);
    // A check that began after this revocation read fresh credentials.
    expect(epochs.begin().revoked(key)).toBe(false);
    expect(revoked.slice(0, index + 1).every((seen) => stalled.revoked(seen))).toBe(true);
  }

  const later = epochs.begin();
  epochs.revoke("worker-late");
  expect(later.revoked("worker-late")).toBe(true);
  expect(later.revoked("worker-0")).toBe(false);
});
