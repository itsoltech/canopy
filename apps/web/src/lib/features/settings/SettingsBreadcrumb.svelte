<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { windowTitle } from "#lib/application-name.ts";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { pluginsSettingsPath } from "#lib/features/plugins/settings/navigation.ts";
  import { workerRecords } from "#lib/features/workers/worker-records.svelte.ts";
  import { settingsOverlay } from "./settings-overlay.svelte.ts";
  import { useSettingsRoute } from "./settings-route.ts";
  import { useSettingsSections } from "./settings-sections.svelte.ts";
  import SettingsSectionMenu from "./SettingsSectionMenu.svelte";

  /**
   * Settings › section, or Settings › section › page below it (a project, a worker): the crumbs link back,
   * the page's name keeps its room. On narrow screens the section is a menu of every section
   * (`SettingsSectionMenu`) in place of the first two crumbs. `#settings-title` names the dialog.
   */
  let {
    class: className,
    open,
    focused = false,
    query = $bindable(),
  }: { class?: ClassValue; open: boolean; focused?: boolean; query: string } = $props();

  const overview = useOverview();
  const records = workerRecords(overview);
  const route = useSettingsRoute();
  const sections = useSettingsSections();

  const section = $derived(sections.current);
  const pluginPage = $derived(Boolean(route.params.pluginId));
  const parent = $derived(pluginPage ? { href: pluginsSettingsPath, label: "Plugins" } : section);

  const leaf = $derived.by(() => {
    const { projectId, workerId } = route.params;

    if (pluginPage) return section?.href === pluginsSettingsPath ? "Plugin settings" : section?.label;

    if (projectId) return overview.project(projectId)?.name ?? "Project";

    if (workerId) return overview.worker(workerId)?.name ?? records.record(workerId)?.name ?? "Worker";

    return undefined;
  });

  $effect(() => {
    if (!open) return;
    settingsOverlay.title = windowTitle("Settings", parent?.label, leaf);

    return () => (settingsOverlay.title = undefined);
  });
</script>

{#if !focused}
  <nav aria-label="Breadcrumb" class={["min-w-0", className]}>
    <ol
      role="list"
      class="flex min-w-0 items-center gap-2 text-base/6 text-zinc-500 sm:text-sm/6 dark:text-zinc-400 [&_[aria-current=page]]:text-zinc-950 dark:[&_[aria-current=page]]:text-white"
    >
      <Crumb href="/settings" class="max-lg:hidden">Settings</Crumb>
      {#if leaf}
        <Crumb href={parent?.href} current={false} class="max-lg:hidden">{parent?.label}</Crumb>
      {:else}
        <Crumb class="max-lg:hidden">{section?.label ?? "Settings"}</Crumb>
      {/if}
      <li class="-ml-2 flex shrink-0 items-center lg:hidden"><SettingsSectionMenu bind:query /></li>
      {#if leaf}<Crumb class={pluginPage ? "max-lg:hidden" : undefined}>{leaf}</Crumb>{/if}
    </ol>
  </nav>
{/if}
<span id="settings-title" class="sr-only">{leaf ?? section?.label ?? "Settings"}</span>
