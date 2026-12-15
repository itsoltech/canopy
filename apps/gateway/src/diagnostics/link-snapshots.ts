import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { DiagnosticsService } from "./service.ts";
import type { DiagnosticsHost } from "./ports.ts";

export function diagnosticsLinks(
  diagnostics: DiagnosticsService,
  host: DiagnosticsHost,
  minutes: number,
  overviewOnly = false,
) {
  const result: ui.DiagnosticsLink[] = [];
  let dropped = Number(diagnostics.workers.limited);

  for (const worker of diagnostics.workers.withConnections(host.connections.values())) {
    const link = diagnostics.link(worker.id, "worker");

    if (link && worker.measured && diagnostics.workerDiagnosticsEnabled) link.measuresSupported = true;

    if (link) {
      const snapshot = link.snapshot(
        minutes,
        worker.name,
        worker.supported,
        host.connections.has(worker.id),
        minutes === 1440 ? diagnostics.history?.values.get(`worker:${worker.id}`) : undefined,
        overviewOnly,
      );

      snapshot.hostResources = link.currentResources(host.connections.get(worker.id));
      result.push(snapshot);
    } else {
      dropped++;
      result.push(
        create(ui.DiagnosticsLinkSchema, {
          targetId: worker.id,
          kind: "worker",
          name: worker.name,
          supported: worker.supported,
          online: host.connections.has(worker.id),
        }),
      );
    }
  }

  for (const peer of diagnostics.peers.peers) {
    const link = diagnostics.link(peer.node_id, "computer");

    if (link)
      result.push(
        link.snapshot(
          minutes,
          peer.display_name || peer.name,
          peer.capabilities.includes("diagnostics_v1"),
          host.computers?.canCall(peer.node_id) ?? false,
          minutes === 1440 ? diagnostics.history?.values.get(`computer:${peer.node_id}`) : undefined,
          overviewOnly,
        ),
      );
    else {
      dropped++;
      result.push(
        create(ui.DiagnosticsLinkSchema, {
          targetId: peer.node_id,
          kind: "computer",
          name: peer.display_name || peer.name,
          supported: peer.capabilities.includes("diagnostics_v1"),
          online: host.computers?.canCall(peer.node_id) ?? false,
        }),
      );
    }
  }

  return { values: result, dropped };
}

/** Thread details need current readings only. Avoid assembling historical windows on each refresh. */
export function workerResources(diagnostics: DiagnosticsService, host: DiagnosticsHost) {
  const local = create(ui.ComputerDiagnosticsSchema, {
    computerId: host.computers?.hello().nodeId ?? "local",
    status: "online",
  });

  for (const link of diagnostics.links.values()) {
    if (link.kind !== "worker") continue;
    const hostResources = link.currentResources(host.connections.get(link.target));

    if (hostResources)
      local.links.push(
        create(ui.DiagnosticsLinkSchema, { targetId: link.target, kind: "worker", online: true, hostResources }),
      );
  }

  const computers = [local];

  for (const peer of diagnostics.peers.peers) {
    const view = diagnostics.peers.view(peer);

    if (view.status !== "online" || view.ageUncertain) continue;

    const links = view.links.flatMap(({ targetId, kind, online, hostResources }) =>
      kind === "worker" && online && hostResources ? [{ targetId, kind, online, hostResources }] : [],
    );

    if (links.length)
      computers.push(create(ui.ComputerDiagnosticsSchema, { computerId: peer.node_id, status: view.status, links }));
  }

  return create(ui.DiagnosticsSnapshotSchema, { computers });
}
