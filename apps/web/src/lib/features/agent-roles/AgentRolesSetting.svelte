<script lang="ts">
  import PreferenceRow from "#lib/features/settings/PreferenceRow.svelte";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import Select from "#lib/shared/ui/Select.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import { saveAgentRolesEnabled } from "./save-setting.ts";

  /**
   * Whether threads can start in project agent roles and delegate to them by name (docs/ui-api.md, "Role agentów").
   * Settings → Threads holds your default (off unless turned on); a project inherits it or turns roles on or off.
   * Turning roles off keeps their files and the threads that already use one.
   */
  let { projectId }: { projectId?: string } = $props();

  const settings = useSettings();
  const defaults = $derived(projectId ? settings.projectDefaults(projectId) : settings.threadDefaults);
  const inherited = $derived(settings.threadDefaults.agentRolesEnabled ?? false);
  const value = $derived(defaults.agentRolesEnabled);

  const set = (enabled: boolean | undefined) => void saveAgentRolesEnabled(settings, projectId, enabled);
</script>

<PreferenceRow
  title="Agent roles"
  description={projectId
    ? "New threads and @ mentions in this project can use its roles. Threads that already use a role keep it."
    : "New threads and @ mentions can use roles from a project's .agents/agents directory, unless the project overrides it."}
  changed={projectId ? value !== undefined : !!value}
  onreset={() => set(undefined)}
>
  {#snippet control()}
    {#if projectId}
      <Select
        name="agentRolesEnabled"
        aria-label="Agent roles"
        class="w-56 sm:w-64"
        disabled={!settings.loaded}
        value={value === undefined ? "inherit" : value ? "on" : "off"}
        options={[
          { value: "inherit", label: `Use my default (${inherited ? "on" : "off"})` },
          { value: "on", label: "On" },
          { value: "off", label: "Off" },
        ]}
        onchange={(choice) => set(choice === "inherit" ? undefined : choice === "on")}
      />
    {:else}
      <Switch
        name="agentRolesEnabled"
        label="Agent roles"
        checked={value ?? false}
        disabled={!settings.loaded}
        onchange={set}
      />
    {/if}
  {/snippet}
</PreferenceRow>
