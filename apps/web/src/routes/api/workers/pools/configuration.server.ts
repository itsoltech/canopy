import { error, isHttpError, json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { readMessage } from "#lib/server/body.ts";
import { encode } from "#lib/shared/wire.ts";

export const noStore = { headers: { "cache-control": "no-store" } };

export function snapshot(value: ui.WorkerPoolsSnapshot) {
  return json(encode(ui.WorkerPoolsSnapshotSchema, value), noStore);
}

// Protobuf decoding errors can include the submitted value. Keep credentials out of responses.
export async function readConfiguration(request: Request) {
  try {
    const draft = await readMessage(request, ui.PoolConfigurationSchema);
    draft.storedCredentials = [];

    return draft;
  } catch (cause) {
    if (isHttpError(cause, 415)) throw cause;
    error(400, "Invalid pool configuration.");
  }
}
