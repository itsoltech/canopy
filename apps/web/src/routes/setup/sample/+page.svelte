<script lang="ts">
  import { findTask } from "#lib/features/explore/catalog.ts";
  import SetupDetailPage from "#lib/features/onboarding/SetupDetailPage.svelte";
  import TaskDraft from "#lib/features/onboarding/TaskDraft.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";

  const sample = findTask("bug-report");
</script>

{#if sample}
  <SetupDetailPage title={sample.title}>
    <section class="grid min-w-0 gap-3" aria-labelledby="sample-requirements">
      <div class="grid gap-1">
        <h2 id="sample-requirements" class="text-lg/7 font-medium text-ink">What you need</h2>
        <p class="text-base/6 text-muted sm:text-sm/6">{sample.needs}</p>
      </div>
      <TaskDraft message={sample.message} projectRequired={false} />
    </section>

    <section class="grid gap-3 rounded-lg border border-divider p-4 sm:p-5" aria-labelledby="sample-result">
      <h2 id="sample-result" class="text-lg/7 font-medium text-ink">Sample result</h2>
      <ol class="list-decimal space-y-1 pl-5 text-base/6 text-ink sm:text-sm/6">
        <li>Rotate the phone while typing. The search field should keep the query.</li>
        <li>Rotate after results load. The query and results should stay visible.</li>
        <li>Rotate back. The query should still be in the field.</li>
      </ol>
      <p class="text-base/6 text-ink sm:text-sm/6">Which phones are affected? Does it happen in both directions?</p>
    </section>
    <p class="text-base/6 sm:text-sm/6"><TextLink href="/setup/privacy">Learn about privacy</TextLink></p>
  </SetupDetailPage>
{:else}
  <SetupDetailPage title="Sample tasks">
    <p><TextLink href="/explore">Explore Canopy</TextLink></p>
  </SetupDetailPage>
{/if}
