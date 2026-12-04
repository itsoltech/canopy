import type { ThreadTransferSession } from "@canopy/contracts";

type Session = Pick<
  ThreadTransferSession,
  "threadId" | "provider" | "profileId" | "providerThreadId" | "providerBindingId"
>;

/** The worker adopted exactly the expected sessions, each with the same provider, profile and binding. */
export function adoptedSessions(expected: readonly Session[], receipt: readonly Session[]) {
  const byThread = new Map(receipt.map((s) => [s.threadId, s]));

  return (
    receipt.length === expected.length &&
    byThread.size === expected.length &&
    expected.every((s) => {
      const a = byThread.get(s.threadId);

      return (
        a?.provider === s.provider &&
        a.profileId === s.profileId &&
        a.providerThreadId === s.providerThreadId &&
        a.providerBindingId === s.providerBindingId
      );
    })
  );
}
