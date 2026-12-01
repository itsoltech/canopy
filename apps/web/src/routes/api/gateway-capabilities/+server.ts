import { json } from "@sveltejs/kit";
import { gatewayCompatibility, clientPreferencesScope } from "#lib/server/gateway.ts";
import { desktopBffMode } from "#lib/server/desktop-origin.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ request }) => {
  const scope = clientPreferencesScope();
  const mode = desktopBffMode();
  const localDesktop = mode === "local";
  const compatibility = await gatewayCompatibility();

  const notice = !localDesktop && compatibility.serverSqliteMigration;

  // Already-open renderers from before the migration can display the compatibility screen and reload.
  const legacyRenderer = notice && request.headers.get("x-canopy-migration-notice") !== "1";

  return json(
    {
      ...compatibility,
      serverSqliteMigration: notice
        ? {
            installationId: notice.installationId,
            docker: notice.docker,
            databaseDirectory: notice.databaseDirectory,
          }
        : undefined,
      ...(legacyRenderer && {
        state: "gateway-update",
        message: "Reload Canopy to review the server database migration before continuing.",
      }),
      clientPreferencesScope: scope,
      localDesktop,
      remoteDesktop: mode === "remote",
      localPushRelaySettings: localDesktop && compatibility.pushRelaySettings === true,
    },
    { headers: { "cache-control": "no-store" } },
  );
};
