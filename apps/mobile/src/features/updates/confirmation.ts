import type { ui } from "@canopy/contracts";
import { appRestartDescription, appRunningTurns } from "@canopy/domain/release/update-actions";
import { confirm } from "../../ui/Confirm";
import { hasUnsentWork } from "./unsent-work";
import type { UpdateRequest } from "./model";
import { appUpdateAvailable } from "@canopy/domain/release/update-plan";

/** The same guard runs before showing confirmation and just before sending the confirmed action. */
export function confirmUpdate(
  request: UpdateRequest,
  snapshot: ui.UpdatesSnapshot | undefined,
  threads: readonly ui.Thread[],
  send: (confirmed: UpdateRequest) => void,
  blocked: (message: string) => void,
): boolean {
  if (request.action === "force_worker") {
    const worker = snapshot?.workers.find((item) => item.workerId === request.workerId);

    if (
      !snapshot?.admin ||
      !worker?.forceUpdateCommandId ||
      worker.forceUpdateCommandId !== request.workerUpdateCommandId
    ) {
      blocked("This update is no longer available. Check the worker’s current status.");

      return true;
    }

    if (request.confirmRestart) return false;

    confirm({
      title: "Update now?",
      description: [
        "By default, Canopy waits for active work to finish.",
        `Updating now interrupts active threads on “${worker.name}”. It also interrupts their nested subagents, even on other workers. Unfinished changes may remain.`,
        "After a successful update, Canopy automatically sends a follow-up to eligible interrupted threads. It asks agents to check progress before continuing.",
      ].join("\n\n"),
      confirm: "Update now",
      action: () => send({ ...request, confirmRestart: true }),
    });

    return true;
  }

  const bulk =
    request.action === "update_all" &&
    snapshot?.run?.state !== "running" &&
    snapshot?.appUpdateSupported &&
    appUpdateAvailable(snapshot.app);

  const retryApp =
    (request.action === "retry_step" && snapshot?.run?.steps[request.updateStepIndex ?? 0]?.kind === "app") ||
    (request.action === "retry_failed" &&
      !!snapshot?.run?.steps.some((step) => step.kind === "app" && ["failed", "blocked"].includes(step.state)));

  if (request.action !== "app" && request.action !== "computer" && !bulk && !retryApp) return false;

  if (request.action !== "computer" && hasUnsentWork()) {
    blocked("Send or discard your drafts and files before updating this computer.");

    return true;
  }

  if (request.confirmRestart) return false;

  const computer =
    request.action === "computer" ? snapshot?.computers.find((item) => item.nodeId === request.nodeId) : undefined;

  const name = computer?.name || snapshot?.computerName || "This computer";
  confirm({
    title: bulk ? "Update all?" : `Update “${name}”?`,
    description: appRestartDescription(
      name,
      appRunningTurns(threads, (computer?.updates ?? snapshot)?.app?.workerId || ""),
      "phone",
    ),
    confirm: bulk ? "Update all" : "Update computer",
    action: () => send({ ...request, confirmRestart: true }),
  });

  return true;
}
