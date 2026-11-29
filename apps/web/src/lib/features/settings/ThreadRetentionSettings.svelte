<script lang="ts">
  import { useSettings } from "./settings-state.svelte.ts";
  import ThreadArchiveDaysForm from "./ThreadArchiveDaysForm.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";

  const settings = useSettings();
</script>

<SettingsGroup
  title="Archived threads"
  description="Permanently deletes threads and their history after this many days in the archive."
>
  <ThreadArchiveDaysForm
    saved={settings.user.threadRetention?.archivedThreadDays ?? 0}
    defaultDays={14}
    loaded={settings.loaded}
    toggle={{
      title: "Auto-delete archived threads",
      name: "autoDeleteArchivedThreads",
      description: "Applies to existing archived threads.",
    }}
    duration={{ title: "Delete after", label: "Days in archive", name: "archivedThreadDays" }}
    onsave={(days) => settings.updateThreadRetention(days)}
  >
    <p>Canopy permanently deletes history 31 days after you delete a thread.</p>
    <p>Workspace files stay unchanged.</p>
    <p>Deletion waits while forks still need a thread’s history.</p>
  </ThreadArchiveDaysForm>
</SettingsGroup>
