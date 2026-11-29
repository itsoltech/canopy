import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { useAppearance } from "../../state/appearance";
import { ThreadArchiveDaysForm } from "./ThreadArchiveDaysForm";

export function ThreadAutoArchiveSettings({ settings }: { settings: ReturnType<typeof useAppearance> }) {
  return (
    <ThreadArchiveDaysForm
      group={{
        title: "Inactivity",
        description: "Canopy counts from the latest activity in the thread or any of its side threads.",
      }}
      toggle={{
        title: "Auto-archive inactive threads",
        description: "Canopy skips pinned, snoozed, working, waiting, and unread threads.",
        resetLabel: "Reset auto-archive inactive threads to default",
      }}
      duration={{ title: "Archive after", label: "Archive after (days)" }}
      notes={[
        "A new inactivity period starts when you change this setting or unarchive a thread.",
        "If you turn on auto-delete, it also applies to threads archived for inactivity.",
      ]}
      saved={settings.user?.threadAutoArchive?.inactiveThreadDays ?? 0}
      defaultDays={30}
      disabled={!settings.user || settings.saving}
      onSave={(days) =>
        settings.update({
          threadAutoArchive: create(ui.ThreadAutoArchiveSettingsSchema, { inactiveThreadDays: days }),
        })
      }
    />
  );
}
