<script lang="ts">
  import ViewPlaceholder from "#lib/features/navigation/ViewPlaceholder.svelte";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";

  const settings = useSettings();

  // Project settings belong to Threads; with it turned off they lead to General, so say that and go there.
  const threadsOn = $derived(!settings.loaded || settings.moduleEnabled("threads"));
</script>

{#if threadsOn}
  <ViewPlaceholder
    view="projects"
    title="Projects are in Settings"
    description="A project groups its workspaces on your workers."
    link={{ label: "Open projects", href: "/settings/projects" }}
  />
{:else}
  <ViewPlaceholder
    view="projects"
    title="Projects need Threads"
    description="Projects group the workspaces that threads run in. Turn on Threads to manage them."
    link={{ label: "Open General settings", href: "/settings/general" }}
  />
{/if}
