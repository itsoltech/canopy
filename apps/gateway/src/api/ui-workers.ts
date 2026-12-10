import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, type HandlerContext } from "@connectrpc/connect";
import { Provider, ui } from "@canopy/contracts";
import { type GatewayCore } from "../core/core.ts";
import { workerGuard } from "../core/worker-administration.ts";
import { workerInstall } from "../updates/install.ts";
import { updatesSnapshot } from "../updates/center-composition.ts";
import { guard } from "./ui-errors.ts";
import { checkLinkedUpdates, requestComputerUpdate } from "../updates/linked.ts";
import { linkedCliAccess } from "../computers/cli-access.ts";
import { linkedWorkerSetting, requireSoftwareOwner, softwareOwner } from "./ui-acp-registry.ts";
import { deviceOf, localService } from "./actor.ts";
import { dismissUpdateFailure, requestOwnAppUpdate } from "../updates/app.ts";
import { manageUpdateRun } from "../updates/center-actions.ts";

/** The app control channel belongs to the desktop app's own bundled gateway and its service token, never a device. */
function localAppOnly(core: GatewayCore, context: HandlerContext) {
  if (core.role !== "desktop" || !localService(context))
    throw new ConnectError("Only the Canopy app on this computer can open its control channel", Code.PermissionDenied);
}

import type { UiHandlers } from "./ui-service.ts";

async function reportAppControl(core: GatewayCore, report: ui.DesktopReport, context: HandlerContext) {
  localAppOnly(core, context);
  await core.appControl.report(report);
  const state = core.appControl.snapshot();

  if (state.phase === "restarting") await core.departures.announce("restarting", state.targetVersion);

  if (["succeeded", "failed"].includes(state.phase))
    await core.departures.recover(state.phase, state.reason, state.targetVersion);

  if (state.phase === "idle" && state.requestId && !state.reason)
    await core.departures.recover("dismissed", "", state.targetVersion);

  return create(ui.DesktopAckSchema);
}

export function workersHandlers(
  core: GatewayCore,
): Pick<
  UiHandlers,
  | "fetchWorkerInstall"
  | "workerSsh"
  | "getUpdates"
  | "manageUpdates"
  | "getWorkerSetup"
  | "createWorkerEnrollment"
  | "revokeWorkerEnrollment"
  | "renameWorker"
  | "rotateWorkerCredential"
  | "revokeWorker"
  | "archiveWorker"
  | "installCli"
  | "checkCliUpdates"
  | "setWorkerCliUpdateSettings"
  | "watchAppControl"
  | "reportAppControl"
> {
  const snapshot = async (planned?: ui.UpdatesSnapshot) => {
    const [value, skillUpdates] = await Promise.all([
      planned ?? updatesSnapshot(core),
      core.environment.sources.db.pendingUpdates(),
    ]);

    value.skillUpdates = skillUpdates;
    value.run = await core.updateCenter.status(value);
    value.canCancelUpdateRun =
      value.admin &&
      value.gatewayState === "waiting_idle" &&
      value.run?.state === "running" &&
      core.updates.canCancelRun(value.run.id);

    return value;
  };

  return {
    workerSsh: (request, context) => core.workerSsh.run(request, context.signal),
    fetchWorkerInstall: (request, context) => workerInstall(core.updates, request, context.signal),

    getUpdates: () => snapshot(),

    manageUpdates: async (request, context) => {
      if (await dismissUpdateFailure(core, request)) return snapshot();

      const bulk = await manageUpdateRun(core, request);

      if (bulk) return snapshot(bulk.planned);

      // One linked computer's app checks its own feed; it installs nothing, so Update all may be running.
      if (request.action === "computer_check") {
        await requestComputerUpdate(core, request.nodeId, "check");

        return snapshot();
      }

      if (request.action !== "check" && (await core.updateCenter.status())?.state === "running")
        throw new ConnectError(
          "Update all is running. Wait for it to finish before starting another update.",
          Code.FailedPrecondition,
        );

      if (request.action === "app") {
        await requestOwnAppUpdate(core, request, deviceOf(context)?.deviceId ?? "");

        return snapshot();
      }

      if (request.action === "desktop") {
        await core.desktopControl.manage(request);

        return snapshot();
      }

      if (request.action === "computer") {
        await requestComputerUpdate(core, request.nodeId, "app");

        return snapshot();
      }

      if (request.action === "check") {
        await checkLinkedUpdates(core);
        // Desktop apps paired with this gateway check their own feeds too; their reports arrive as they finish.
        await core.desktopControl.check();

        if (core.role === "desktop") {
          await core.appControl.check();

          // Checking the owner's app needs no permission to replace a gateway binary.
          if (!(await core.updates.snapshot()).admin) return snapshot();
        }
      }

      await core.updates.manage(request);

      return snapshot();
    },

    watchAppControl: (hello, context) => {
      localAppOnly(core, context);

      return core.appControl.watch(hello, context.signal);
    },
    reportAppControl: (report, context) => reportAppControl(core, report, context),

    getWorkerSetup: () =>
      workerGuard(async () => {
        const setup = await core.workers.setup();
        const updates = await core.updates.snapshot();
        setup.gatewayVersion = updates.gatewayVersion;
        setup.channel = updates.channel;

        return setup;
      }),

    createWorkerEnrollment: (r) => workerGuard(() => core.workers.create(r.name, r.tags)),

    revokeWorkerEnrollment: (r) =>
      workerGuard(async () => {
        await core.workers.revokeEnrollment(r.id);

        return create(ui.WorkerOperationResponseSchema);
      }),

    renameWorker: (r) =>
      workerGuard(async () => {
        await core.workers.manage(r.workerId, "rename", r.name);

        return create(ui.WorkerOperationResponseSchema);
      }),

    rotateWorkerCredential: (r) =>
      workerGuard(async () =>
        create(ui.RotateWorkerCredentialResponseSchema, {
          credential: await core.workers.manage(r.workerId, "rotate"),
        }),
      ),

    revokeWorker: (r) =>
      workerGuard(async () => {
        await core.workers.manage(r.workerId, "revoke");

        return create(ui.WorkerOperationResponseSchema);
      }),

    archiveWorker: (r) =>
      workerGuard(async () => {
        await core.workers.manage(r.workerId, "archive");

        return create(ui.WorkerOperationResponseSchema);
      }),

    ...cliHandlers(core),
  };
}

function cliHandlers(
  core: GatewayCore,
): Pick<UiHandlers, "installCli" | "checkCliUpdates" | "setWorkerCliUpdateSettings"> {
  return {
    installCli: (request, context) =>
      guard(() => {
        if (request.provider === Provider.ACP || request.provider === Provider.ANTIGRAVITY)
          requireSoftwareOwner(core, context, "manage CLI updates");

        return core.installCli(request, context.signal);
      }),

    checkCliUpdates: (request, context) =>
      guard(() => {
        const canCheckAcp = context.values.get(linkedWorkerSetting)
          ? linkedCliAccess(core.computers, context.requestHeader.get("canopy-linked-peer") ?? "").keyed
          : !!softwareOwner(core, context);

        return core.checkCliUpdates(request, canCheckAcp, context.signal);
      }),
    setWorkerCliUpdateSettings: (request) =>
      guard(async () => {
        await core.setWorkerCliUpdateSettings(request);

        return create(ui.WorkerOperationResponseSchema);
      }),
  };
}
