import { posix, win32 } from "node:path";
import { acpPresetForCommand } from "@canopy/domain/acp-agents";
import { enabledOn, type AssignmentRow, type InstanceRow } from "./instance-config.ts";

export interface ReportedAcpIdentity {
  path: string;
  agentId: string;
  toolId: string;
}

interface WorkerIdentities {
  id: string;
  acp_identities: readonly ReportedAcpIdentity[];
}

/** The worker verifies registry receipts and installed packages. A display name or an absolute executable basename proves no identity. */
export function workerAgentId(row: InstanceRow, assignment: AssignmentRow | undefined, worker: WorkerIdentities) {
  if (row.harness !== "acp") return "";
  const command = assignment?.overrides.binaryPath ?? row.runtime?.binaryPath ?? "";
  const args = assignment?.overrides.launchArgs ?? row.runtime?.launchArgs ?? [];

  const preset = acpPresetForCommand(command, args);

  if (preset) return preset.id;

  if (!enabledOn(row, assignment) || (!posix.isAbsolute(command) && !win32.isAbsolute(command))) return "";

  return worker.acp_identities.find((t) => t.toolId === row.id && t.path === command)?.agentId ?? "";
}

export function instanceAgentId(
  row: InstanceRow,
  assignments: readonly AssignmentRow[],
  workers: readonly WorkerIdentities[],
) {
  if (row.harness !== "acp") return "";
  const command = row.runtime?.binaryPath ?? "";
  const args = row.runtime?.launchArgs ?? [];
  const preset = acpPresetForCommand(command, args);

  if (preset) return preset.id;
  const ids = new Set<string>();

  for (const worker of workers) {
    const assignment = assignments.find(
      (a) => a.harness === "acp" && a.instance_id === row.id && a.worker_id === worker.id,
    );

    const overrides = assignment?.overrides;

    if (overrides?.binaryPath !== undefined && overrides.binaryPath !== command) continue;

    if (
      overrides?.launchArgs &&
      (args.length !== overrides.launchArgs.length || overrides.launchArgs.some((v, i) => v !== args[i]))
    )
      continue;
    const id = workerAgentId(row, assignment, worker);

    if (id) ids.add(id);
  }

  return ids.size === 1 ? ([...ids][0] ?? "") : "";
}
