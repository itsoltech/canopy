import { backgroundFailure } from "../background-failure.ts";
import { DiagnosticsService, sendDiagnosticsInvalidation, type DiagnosticsOptions } from "../diagnostics/index.ts";
import { coreState, type GatewayCoreOptions } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

export function createCoreDiagnostics(core: GatewayCore, options: GatewayCoreOptions): DiagnosticsService {
  return new DiagnosticsService({
    runtime: options.runtime,
    userId: options.userId,
    ...diagnosticsOptions(options),
    get computers() {
      return core.computers;
    },
    get connections() {
      return core.link.connections;
    },
    run: (effect) => core[coreState].actions.run(effect),
    transaction: (perform) => core[coreState].actions.transaction(perform),
    backgroundFailure: (operation) => backgroundFailure(operation, options.log),
    trackDevice: (id, controller) => core.mobile.track(id, controller),
    hubSnapshot: () => core.hub.snapshot(),
    invalidateGrant: (destination, value) => {
      if (core.computers) sendDiagnosticsInvalidation(core.computers, destination, value);
    },
    uploadAttachment: (name, data) => core.uploadAttachment(name, data),
    createThread: (input) => core.createThread(input),
  });
}

/** Every diagnostics option, each one named: a new option does not compile until it is forwarded here. */
function diagnosticsOptions(options: DiagnosticsOptions) {
  return {
    diagnosticsEnabled: options.diagnosticsEnabled,
    gatewayDiagnosticsEnabled: options.gatewayDiagnosticsEnabled,
    workerDiagnosticsEnabled: options.workerDiagnosticsEnabled,
    clientDiagnosticsEnabled: options.clientDiagnosticsEnabled,
    logsDiagnosticsEnabled: options.logsDiagnosticsEnabled,
    diagnosticsLogDirectory: options.diagnosticsLogDirectory,
    diagnosticsStorage: options.diagnosticsStorage,
    logSources: options.logSources,
  } satisfies Required<DiagnosticsOptions>;
}
