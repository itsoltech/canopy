import { useEffect, useRef, useState } from "react";
import { equals } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { workerUpdateSignature } from "@canopy/domain/update-checks";
import { useOverviewEvents } from "../../state/overview-bus";

const UPDATE_EVENTS = new Set(["updatesChanged", "desktopUpdate", "gatewayDeparture", "workerRemoved"]);

/** Merge update notices; worker and computer heartbeats only reload when update-relevant fields change. */
export function useUpdateNotices(active: boolean, online: boolean) {
  const [pushed, setPushed] = useState(false);
  const [nudge, setNudge] = useState(0);
  const workers = useRef(new Map<string, string>());
  const computers = useRef(new Map<string, ui.LinkedComputer>());
  const sawFeeds = useRef(false);

  useOverviewEvents((update) => {
    const change = update.change;

    if (change.case === "feeds") {
      const next = change.value.pushed.includes("updates");
      setPushed(next);

      // The first feeds event arrives right beside the initial GetUpdates read; only re-subscriptions nudge.
      if (!sawFeeds.current) {
        sawFeeds.current = true;

        return;
      }

      if (next) setNudge((n) => n + 1);

      return;
    }

    if (change.case === "computer") {
      const current = { ...change.value, lastSeenMs: 0n };
      const previous = computers.current.get(current.nodeId);
      computers.current.set(current.nodeId, current);

      if (previous && equals(ui.LinkedComputerSchema, previous, current)) return;
      setNudge((n) => n + 1);

      return;
    }

    if (change.case === "computerRemoved") {
      computers.current.delete(change.value);
      setNudge((n) => n + 1);

      return;
    }

    if (change.case === "worker") {
      const signature = workerUpdateSignature(change.value);
      const previous = workers.current.get(change.value.id);
      workers.current.set(change.value.id, signature);

      if (previous === undefined || previous === signature) return;
    } else if (
      !UPDATE_EVENTS.has(change.case ?? "") &&
      !(change.case === "linkedReadCompleted" && change.value === "GetComputerUpdates")
    )
      return;

    setNudge((n) => n + 1);
  });

  useEffect(() => {
    if (!active || !online) {
      setPushed(false);
      sawFeeds.current = false;
    }
  }, [active, online]);

  return { pushed, nudge };
}
