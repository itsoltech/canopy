import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { useAppearance } from "../../state/appearance";
import { ThreadArchiveDaysForm } from "./ThreadArchiveDaysForm";

export function ThreadRetentionSettings({ settings }: { settings: ReturnType<typeof useAppearance> }) {
  return (
    <ThreadArchiveDaysForm
      group={{
        title: "Archived threads",
        description: "Permanently deletes threads and their history after this many days in the archive.",
      }}
      toggle={{
        title: "Auto-delete archived threads",
        description: "Applies to existing archived threads.",
        resetLabel: "Reset auto-delete archived threads to default",
      }}
      duration={{ title: "Delete after", label: "Days in archive" }}
      notes={[
        "Canopy permanently deletes history 31 days after you delete a thread.",
        "Workspace files stay unchanged.",
        "Deletion waits while forks still need a thread’s history.",
      ]}
      saved={settings.user?.threadRetention?.archivedThreadDays ?? 0}
      defaultDays={14}
      disabled={!settings.user || settings.saving}
      onSave={(days) =>
        settings.update({ threadRetention: create(ui.ThreadRetentionSettingsSchema, { archivedThreadDays: days }) })
      }
    />
  );
}
