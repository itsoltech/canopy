import type { ActivityNotchItem } from "@canopy/ui/desktop";
import type { OverviewState } from "#lib/features/overview/overview-state.svelte.ts";
import { showsWorker } from "#lib/features/overview/workers.ts";
import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
import type { SettingsState } from "#lib/features/settings/settings-state.svelte.ts";
import { ActivityNotchProjectMarks } from "./activity-notch-project-marks.ts";
import { activityNotchSnapshot } from "./activity-notch.ts";
import { activitySources } from "./activity-sources.ts";
import type { GatewayCapabilities } from "./gateway-capabilities.svelte.ts";

export function watchActivityNotch(
  overview: OverviewState,
  settings: SettingsState,
  gateway: GatewayCapabilities,
): (() => void) | undefined {
  const setActivityNotch = window.canopyDesktop?.setActivityNotch;

  if (!setActivityNotch) return;
  let lastSnapshot: string | undefined;
  let active = $state(true);
  let timeRevision = $state(0);
  let imageRevision = $state(0);
  const projectMarks = new ActivityNotchProjectMarks(() => imageRevision++);

  const publish = (items: readonly ActivityNotchItem[]) => {
    const key = JSON.stringify(items);

    if (key === lastSnapshot) return;
    lastSnapshot = key;
    void setActivityNotch(items).catch(() => {
      if (lastSnapshot === key) lastSnapshot = undefined;
    });
  };

  const stop = $effect.root(() => {
    $effect(() => {
      const source =
        active && devicePreferences.values.activityNotch === "on"
          ? activitySources(overview, settings, gateway)
          : undefined;

      if (!source) {
        projectMarks.clear();
        publish([]);

        return;
      }

      void timeRevision;
      void imageRevision;

      const visibleImages = new Set<string>();

      const { items, expiresAt } = activityNotchSnapshot({
        ...source,
        markForProject: (id) => projectMarks.mark(overview.project(id), visibleImages),
        projectOf: (id) => overview.project(id),
        workerOf: (thread) => {
          const worker = overview.worker(thread.workerId);

          if (!showsWorker(thread, worker, overview.workers, overview.computers.size)) return undefined;

          return worker?.name || overview.machine(thread.nodeId) || "Unknown worker";
        },
      });

      projectMarks.retain(visibleImages);
      publish(items);

      if (!Number.isFinite(expiresAt)) return;

      const timer = setTimeout(() => timeRevision++, Math.min(2_147_483_647, Math.max(0, expiresAt - Date.now())));

      return () => clearTimeout(timer);
    });
  });

  const hide = () => {
    active = false;
    projectMarks.clear();
    publish([]);
  };

  const show = () => {
    active = true;
  };

  const refreshTime = () => {
    if (!document.hidden) timeRevision++;
  };

  window.addEventListener("pagehide", hide);
  window.addEventListener("pageshow", show);
  document.addEventListener("visibilitychange", refreshTime);

  return () => {
    stop();
    projectMarks.clear();
    window.removeEventListener("pagehide", hide);
    window.removeEventListener("pageshow", show);
    document.removeEventListener("visibilitychange", refreshTime);
    publish([]);
  };
}
