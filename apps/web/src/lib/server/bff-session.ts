import { BffSession } from "./bff-state.ts";
import { gateway, onGatewayTargetChange } from "./gateway.ts";

let session: BffSession | undefined;

/** Drop read models and any backoff waiting for the pre-migration gateway to resume. */
export function resetBffSession() {
  session?.close();
  session = undefined;
}

const stop = onGatewayTargetChange(resetBffSession);

import.meta.hot?.dispose(() => {
  stop();
  session?.close();
});

export function bffSession() {
  const api = gateway();

  if (!session || session.api !== api) {
    session?.close();
    session = new BffSession(api);
  }

  return session;
}
