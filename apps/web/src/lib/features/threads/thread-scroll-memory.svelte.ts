import { untrack } from "svelte";
import { rememberThreadScroll, type ThreadScrollPosition } from "@canopy/client-state/thread-scroll";
import { devicePreferences as device } from "../settings/device-preferences.svelte.ts";
import type { ComposerCompaction } from "./components/composer-compaction.ts";
import { feedScrollKey, resolveFeedScrollKey, type FeedRow } from "./feed.ts";
import type { WorkFolds } from "./work-folds.svelte.ts";
import { timelineRecovery } from "#lib/features/diagnostics/client.ts";

export function threadScrollMemory(
  id: string,
  compaction: ComposerCompaction,
  publish: (compact: boolean) => void,
  creation?: ThreadScrollPosition,
) {
  let prepared = $state(false);
  let current = $state.raw<readonly FeedRow[]>([]);

  return {
    get prepared() {
      return prepared;
    },
    get initial() {
      return creation ?? untrack(() => device.view.threadScroll.find((entry) => entry.threadId === id)?.position);
    },
    key(identity: string) {
      if (identity.startsWith("creation:")) {
        const row = current.find(
          (row) =>
            row.kind === "timeline" &&
            !row.history &&
            (identity === "creation:start"
              ? row.row.kind === "turn-start"
              : row.row.kind === "input" || (row.row.kind === "item" && Boolean(row.row.inputOf))),
        );

        return row?.key ?? identity;
      }

      return resolveFeedScrollKey(current, identity);
    },
    identity(key: string) {
      const row = current.find((row) => row.key === key);

      return row ? feedScrollKey(row) : key;
    },
    prepare(rows: readonly FeedRow[], folds: WorkFolds, historyOpen: boolean, expanded = false): boolean {
      current = rows;
      folds.updateGroups(rows, expanded);

      if (prepared) return historyOpen;
      const initial = this.initial;
      const key = initial?.mode === "anchor" ? initial.key : undefined;

      if (key?.startsWith("history:") && !historyOpen) return true;
      const ownKey = key?.replace(/^history:[^:]+:/, "");

      if (ownKey && folds.revealKey(ownKey)) return historyOpen;
      const group = rows.find((row) => row.kind === "work-group" && row.items.includes(ownKey ?? ""));
      const groupKey = group?.key.replace(/^history:[^:]+:/, "");

      if (groupKey && !folds.groups.has(groupKey)) {
        folds.toggleGroup(groupKey, true);

        return historyOpen;
      }

      prepared = true;

      return historyOpen;
    },
    save(position: ThreadScrollPosition) {
      const row = position.mode === "anchor" ? current.find((row) => row.key === position.key) : undefined;
      const saved = position.mode === "anchor" && row ? { ...position, key: feedScrollKey(row) } : position;
      device.setView({ threadScroll: rememberThreadScroll(device.view.threadScroll, id, saved) });
    },
    restored(following: boolean) {
      if (!following && !creation) {
        compaction.fold();
        publish(true);
      }
    },
    recovered() {
      timelineRecovery("position_timeout");
    },
  };
}
