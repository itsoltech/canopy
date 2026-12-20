import { isEntityId, splitId } from "@canopy/domain/computers";
import { Predicate } from "effect";
import { desktopTask } from "./desktop-approval.ts";
import type { StoredCall } from "./types.ts";

const fields = new Set([
  "provider",
  "provider_instance",
  "prompt",
  "worker_id",
  "project_id",
  "workspace_id",
  "required_agent_tool",
]);

/** Only the resolved shortcut can use the computer's scratch directory without a project grant.
 * Never extend that authority to a parent, attachments or additional placement options. */
export function desktopPlacement(call: StoredCall) {
  if (!call.tool.desktopShortcut || !desktopTask(call)) return;
  const { project_id: project, workspace_id: workspace, worker_id: worker } = call.arguments;

  if (
    !Predicate.isString(project) ||
    !Predicate.isString(workspace) ||
    !Predicate.isString(worker) ||
    ![project, workspace, worker].every(isEntityId) ||
    splitId(project).node !== splitId(workspace).node ||
    splitId(worker).node !== splitId(workspace).node ||
    Object.keys(call.arguments).some((key) => !fields.has(key))
  )
    return;

  return { project, workspace, worker };
}
