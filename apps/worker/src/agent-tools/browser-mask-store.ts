import { writeFileSync } from "node:fs";
import { sessionMarked } from "./browser-logins.ts";
import type { PrivateBrowserInput } from "./browser-private-input.ts";

export function checkpointMasks(path: string, session: string, input: PrivateBrowserInput, key?: Uint8Array) {
  input.suspendRecovery = () => {
    // Preserve the masks for owner review but revoke automatic resume before dispatch.
    writeFileSync(path, input.seal(session, key), { mode: 0o600, flush: true });

    return () => {
      if (!input.closed && input.document) saveMasks(path, session, input, key, "w");
    };
  };
}

export function saveMasks(
  path: string,
  session: string,
  input: PrivateBrowserInput,
  key: Uint8Array | undefined,
  flag: "wx" | "w",
) {
  const sealed = sessionMarked(session) ? "" : input.seal(session, key, input.document);
  writeFileSync(path, sealed, { flag, mode: 0o600, flush: true });

  if (sealed && input.document) checkpointMasks(path, session, input, key);
  else delete input.suspendRecovery;
}
