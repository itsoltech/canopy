import { hkdfSync } from "node:crypto";
import type { GatewayCoreOptions } from "./core-context.ts";

/** Shared only by the owner takeover and the same thread's authorized snapshot. */
export function browserMaskKey(
  { browserMaskRoot, userId }: Pick<GatewayCoreOptions, "browserMaskRoot" | "userId">,
  workerId: string,
  threadId: string,
) {
  if (!browserMaskRoot) return;
  const scope = JSON.stringify([userId, workerId, threadId]);

  return new Uint8Array(hkdfSync("sha256", browserMaskRoot, "canopy/browser-masks/v1", scope, 32));
}
