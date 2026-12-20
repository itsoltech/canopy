import { computerLink, ui, update, CommandSchema, WorkerEnrollmentService, WorkerLinkService } from "@canopy/contracts";
import { SERVED } from "../computers/remote-policy.ts";

export { diagnosticMethodId as methodId } from "@canopy/domain/diagnostics";

import { diagnosticMethodId as methodId } from "@canopy/domain/diagnostics";
import { registered } from "./registered-method.ts";

export { registered, type RegisteredMethod } from "./registered-method.ts";

export const MAX_METHODS = 720;

export const RPC_METHODS = [
  ui.GatewayService,
  ui.MobilePairingService,
  ui.DesktopPairingService,
  ui.DesktopControlService,
  ui.DesktopWorkerService,
  ui.DesktopMigrationService,
  WorkerLinkService,
  WorkerEnrollmentService,
  update.UpdateService,
  computerLink.ComputerLinkService,
].flatMap((service) => service.methods.map((method) => registered(method)));

export const COMMAND_METHODS = CommandSchema.fields.flatMap((field) =>
  field.oneof?.name === "kind"
    ? [
        {
          id: methodId(`command:${field.localName}`),
          name: `worker.command/${field.localName}`,
          layer: "command",
          stream: false,
          interactive: false,
        },
      ]
    : [],
);

export const LINKED_METHODS = [
  ...ui.GatewayService.methods,
  ...computerLink.DiagnosticsService.methods,
  ...computerLink.UsageService.methods,
  ...computerLink.ThreadMirrorService.methods,
  ...computerLink.LinkedAgentsService.methods,
  ...computerLink.ConfigSyncService.methods,
  ...computerLink.ComputerMoveService.methods,
  ...computerLink.ComputerUpdateService.methods,
].flatMap((method) => (SERVED.has(method.name) ? [registered(method, "home")] : []));
