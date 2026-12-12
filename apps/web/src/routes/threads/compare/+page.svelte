<script lang="ts">
  import { page } from "$app/state";
  import { usePageTitle } from "#lib/page-title.svelte.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import CompareAnswers from "#lib/features/threads/compare/CompareAnswers.svelte";
  import { reviews } from "#lib/features/threads/compare/reviews.ts";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";

  const capabilities = useGatewayCapabilities();
  const overview = useOverview();
  const scope = $derived(capabilities?.clientPreferencesScope);
  const query = $derived(page.url.searchParams);
  const projectId = $derived(query.get("project") ?? "");
  const project = $derived(overview.project(projectId));
  const store = $derived(scope && reviews(scope, projectId));

  const initial = $derived(
    store && store.find(query.get("review") ?? "", query.get("first") ?? "", query.get("second") ?? ""),
  );

  usePageTitle(() => [project?.name, "Compare answers"]);
</script>

<div class="flex h-full min-w-0 flex-col bg-surface text-ink">
  <TopBar>
    {#if project}<Crumb current={false}>{project.name}</Crumb>{/if}
    <Crumb>Compare answers</Crumb>
  </TopBar>
  {#if project && project.kind !== "scratch" && store && initial}
    {#key initial}
      <CompareAnswers class="flex-1" {projectId} {initial} save={store.save} />
    {/key}
  {:else}
    <EmptyState
      class="m-4"
      title="Comparison unavailable"
      description="Open a project thread and choose Compare answers."
    />
  {/if}
</div>
