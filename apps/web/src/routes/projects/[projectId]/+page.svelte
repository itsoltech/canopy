<script lang="ts">
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import ModulePage from "#lib/features/navigation/ModulePage.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import ProjectDetail from "#lib/features/projects/ProjectDetail.svelte";
  import { provideModuleRoute } from "#lib/features/settings/module-route.svelte.ts";
  import type { PageProps } from "./$types";

  let { form, params }: PageProps = $props();
  const overview = useOverview();
  const name = $derived(overview.project(params.projectId)?.name ?? "Project");

  provideModuleRoute({ scope: "/projects", form: () => form });
</script>

<ModulePage title="Projects" pageTitle={["Projects", name]}>
  {#snippet crumbs()}
    <Crumb href="/projects">Projects</Crumb>
    <Crumb>{name}</Crumb>
  {/snippet}
  {#key params.projectId}<ProjectDetail />{/key}
</ModulePage>
