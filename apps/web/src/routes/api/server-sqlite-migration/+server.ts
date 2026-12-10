import { json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { readMessage } from "#lib/server/body.ts";
import { resetBffSession } from "#lib/server/bff-session.ts";
import { call } from "#lib/server/gateway.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = async ({ request }) => {
  const acknowledgement = await readMessage(request, ui.AcknowledgeServerSqliteMigrationRequestSchema);
  await call((gateway) => gateway.acknowledgeServerSqliteMigration(acknowledgement));

  resetBffSession();

  return json({}, { headers: { "cache-control": "no-store" } });
};
