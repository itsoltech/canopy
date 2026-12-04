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

    if (link)
      result.push(
        link.snapshot(
          minutes,
          worker.name,
          worker.supported,
          host.connections.has(worker.id),
          minutes === 1440 ? diagnostics.history?.values.get(`worker:${worker.id}`) : undefined,
          overviewOnly,
        ),
      );
    else {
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
