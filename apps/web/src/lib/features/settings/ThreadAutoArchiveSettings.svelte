<script lang="ts">
  import { useSettings } from "./settings-state.svelte.ts";
  import ThreadArchiveDaysForm from "./ThreadArchiveDaysForm.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";

  const settings = useSettings();
</script>

<SettingsGroup
  title="Inactivity"
  description="Canopy counts from the latest activity in a thread and its side threads."
>
  <ThreadArchiveDaysForm
    saved={settings.user.threadAutoArchive?.inactiveThreadDays ?? 0}
    defaultDays={30}
    loaded={settings.loaded}
    toggle={{
      title: "Auto-archive inactive threads",
      name: "autoArchiveInactiveThreads",
      description: "Canopy skips pinned, snoozed, working, waiting, and unread threads.",
    }}
    duration={{ title: "Archive after", label: "Archive after (days)", name: "inactiveThreadDays" }}
    onsave={(days) => settings.updateThreadAutoArchive(days)}
  >
    <p>The timer restarts when you change this setting or unarchive a thread.</p>
    <p>If you turn on auto-delete, it also applies to threads archived for inactivity.</p>
  </ThreadArchiveDaysForm>
</SettingsGroup>
