import { json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { readMessage } from "#lib/server/body.ts";
import { bffSession } from "#lib/server/bff-session.ts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

const response = (value: ui.UpdatesSnapshot) =>
  json(encode(ui.UpdatesSnapshotSchema, value), { headers: { "cache-control": "no-store" } });

// Several windows may poll progress just after the overview feed refreshed the shared snapshot.
const POLL_MAX_AGE_MS = 1000;

export const GET: RequestHandler = async ({ url }) =>
  response(
    await call((api) =>
      bffSession().reads.read(
        "GetUpdates",
        ui.UpdatesSnapshotSchema,
        (signal) => api.getUpdates({}, { signal }),
        url.searchParams.get("refresh") === "1"
          ? -1
          : url.searchParams.get("poll") === "1"
            ? POLL_MAX_AGE_MS
            : undefined,
      ),
    ),
  );

export const POST: RequestHandler = async ({ request }) => {
  const message = await readMessage(request, ui.ManageUpdatesRequestSchema);

  const value = await call(async (api) => {
    const session = bffSession();
    const updates = await api.manageUpdates(message, { timeoutMs: 150_000 });
    session.reads.invalidate("GetUpdates");

    return updates;
  });

  return response(value);
};
