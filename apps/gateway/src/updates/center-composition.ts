import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { GatewayCore } from "../core/core.ts";
import { coreWorkers } from "../core/core-providers.ts";
import { coreState } from "../core/core-context.ts";
import { UpdateCenter } from "./center.ts";
import { UpdateRunStore } from "./run-store.ts";
import { AutoUpdateStore } from "./auto-store.ts";
import { linkedUpdates, requestComputerUpdate } from "./linked.ts";
import { manageRunWorker } from "./center-actions.ts";
import { resumeUpdatedThreads } from "./force-worker.ts";

/** With `linked`, linked computers' apps too; a linked computer asking for this one's snapshot gets it without. */
export async function updatesSnapshot(core: GatewayCore, linked = true) {
  const value = await core.updates.snapshot();
  value.departure = await core.departures.snapshot();
  const states = await core.desktopControl.states();
  value.cliWorkers = await coreWorkers(core);
  value.autoUpdateSupported = true;

  for (const worker of value.workers) {
    if (!linked || !value.admin || !core.online.has(worker.workerId)) worker.forceUpdateCommandId = "";

    // The local-mode worker never opens desktop control: the app updates it with itself.
    if (worker.installKind !== "desktop" || worker.bundled) continue;
    worker.desktop =
      states.find((s) => s.workerId === worker.workerId) ??
      create(ui.DesktopUpdateStateSchema, {
        workerId: worker.workerId,
        version: worker.version,
        disabledReason:
          "Pair this desktop app with this gateway. If already paired, update it once in Settings → App updates.",
      });
    worker.reason = worker.desktop.disabledReason;
  }

  if (core.role === "desktop") {
    value.app = core.appControl.snapshot();
    value.appUpdateSupported = core.appControl.supportsUpdates;
    value.computerName = core.computers?.hello().name || "This computer";

    if (linked) value.computers = await linkedUpdates(core);
  }

  return value;
}

export function createUpdateCenter(core: GatewayCore) {
  const { runtime, userId } = core[coreState].options;
  const store = new UpdateRunStore(runtime, userId);
  const auto = new AutoUpdateStore(runtime, userId);

  return new UpdateCenter({
    resumeThreads: () => resumeUpdatedThreads(core),
    read: () => store.read(),
    write: async (run, departure) => {
      await store.write(run, departure);
      core.feeds.updatesChanged();
    },
    snapshot: () => updatesSnapshot(core),
    manage: (request, nodeId, runId) => manageRunWorker(core, request, nodeId, runId),
    cancelGateway: (id, persist) =>
      core.updates.cancelWaitingRun(id, (target) => core.departures.cancelUpdate(target, persist)),
    app: async () => {
      await core.appControl.request({ nodeId: "", name: "" });

      return core.appControl.snapshot().requestId;
    },
    desktop: async (request) => {
      await core.desktopControl.manage(request);

      return (await core.desktopControl.states()).find((state) => state.workerId === request.workerId)?.requestId;
    },
    computer: async (nodeId) => {
      const snapshot = await requestComputerUpdate(core, nodeId, "app");

      return snapshot.app?.requestId ?? "";
    },
    automatic: {
      due: () => auto.due([...core.online]),
      ready: () => core.updates.kind !== "binary" || core.updates.controlReady,
    },
  });
}
