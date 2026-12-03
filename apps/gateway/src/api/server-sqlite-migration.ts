import { create, isMessage } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { dirname } from "node:path";
import { SERVER_SQLITE_MIGRATION_REQUIRED, ui } from "@canopy/contracts";
import { acknowledgeServerSqliteMigration, serverSqliteMigrationNotice } from "@canopy/db/sqlite-bootstrap";
import { installKind } from "@canopy/updater";
import type { GatewayRole } from "../role.ts";
import { mobileIdentity } from "../core/mobile-devices.ts";
import { serviceIdentity } from "./auth.ts";
import type { Handler } from "./routed-context.ts";
import type { UiHandlers } from "./ui-service.ts";

export class ServerSqliteMigration {
  #notice: ui.ServerSqliteMigration | undefined;

  get notice() {
    return this.#notice;
  }

  static open(role: GatewayRole, path: string | undefined, kind = installKind()) {
    return role === "server" && path ? new ServerSqliteMigration(path, kind === "docker") : undefined;
  }

  private constructor(
    private readonly path: string,
    docker: boolean,
  ) {
    const imported = serverSqliteMigrationNotice(path);
    this.#notice =
      imported &&
      create(ui.ServerSqliteMigrationSchema, {
        installationId: imported.installationId,
        docker,
        databaseDirectory: dirname(path),
      });
  }

  async acknowledge(installationId: string) {
    if (!installationId || (this.notice && this.notice.installationId !== installationId))
      throw new ConnectError(
        "SQLite migration acknowledgment does not match this installation",
        Code.FailedPrecondition,
      );

    try {
      // The authority verifies the installation again, including repeated calls after a restart.
      await acknowledgeServerSqliteMigration(this.path, installationId);
    } catch {
      throw new ConnectError("Could not verify or save this SQLite migration acknowledgment", Code.FailedPrecondition);
    }

    this.#notice = undefined;
  }
}

// GatewayService carries the owner's UI and a few connection and background operations. WorkerLink,
// UpdateService, device credential exchanges and agent tools have separate routes or call the core directly.
const available = new Set<string>([
  "getUpdates",
  "manageUpdates",
  "watchAppControl",
  "reportAppControl",
  "createDesktopPairing",
  "createMobilePairing",
  "getMobileDevices",
  "unpairMobileDevice",
  "revokeMobileDevice",
  "revokeMobilePairing",
  "getWorkerSetup",
  "createWorkerEnrollment",
  "revokeWorkerEnrollment",
  "getNetworkAccess",
  "fetchWorkerInstall",
  "setMobilePushSubscription",
  "beginManagedMobilePush",
  "completeManagedMobilePush",
  "resolveMobilePush",
  "listDismissibleMobilePush",
  "watchDiagnosticsLogSource",
  "replyDiagnosticsLogSource",
  "submitDiagnostics",
] satisfies (keyof UiHandlers)[]);

/** Guard inbound UI calls after authentication and before dispatch, forwarding or draft bookkeeping. */
export function guardServerSqliteMigration(gate: ServerSqliteMigration | undefined, handlers: UiHandlers) {
  if (!gate?.notice) return handlers;
  // SAFETY: Each wrapper invokes the same handler with its original decoded message and RPC context.
  const own = handlers as Record<string, Handler>;

  for (const method of ui.GatewayService.methods) {
    if (method.localName === "getClientCapabilities" || method.localName === "acknowledgeServerSqliteMigration")
      continue;
    const run = own[method.localName]!;

    own[method.localName] = (request, context) => {
      if (gate.notice) {
        // Pairing from a newly connected client may need to turn on the listener.
        const enablesNetwork =
          method.localName === "updateNetworkAccess" &&
          isMessage(request, ui.UpdateNetworkAccessRequestSchema) &&
          request.action === "set_enabled" &&
          request.enabled;

        if (!available.has(method.localName) && !enablesNetwork)
          throw new ConnectError(SERVER_SQLITE_MIGRATION_REQUIRED, Code.FailedPrecondition);

        // Only an authenticated owner client may enable the listener or mint an owner credential via pairing.
        if (!context.values.get(serviceIdentity) && !context.values.get(mobileIdentity))
          throw new ConnectError("Gateway owner authentication is required", Code.PermissionDenied);
      }

      return run(request, context);
    };
  }

  return handlers;
}
