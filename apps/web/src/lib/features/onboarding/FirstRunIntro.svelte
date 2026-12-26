<script lang="ts">
  import { usePageTitle } from "#lib/page-title.svelte.ts";
  import { applicationIcon } from "#lib/application-name.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { findTask, taskHref } from "#lib/features/explore/catalog.ts";
  import TipMenu from "#lib/features/explore/TipMenu.svelte";
  import { canPreviewImport } from "#lib/features/imports/import-suggestion.ts";
  import { useModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import SetupFrame from "./SetupFrame.svelte";
  import SetupImport from "./SetupImport.svelte";
  import { setupAgentReady } from "./setup-agent.ts";
  import { chooseSetupWorker } from "./setup-state.ts";

  const overview = useOverview();
  const models = useModelCatalog();
  const capabilities = useGatewayCapabilities();
  const examples = ["email", "compare-documents", "prepare-meeting"].flatMap((id) => findTask(id) ?? []);

  const worker = $derived(
    chooseSetupWorker(
      overview.ownWorkers,
      devicePreferences.view.onboardingWorkerId,
      models,
      capabilities?.localDesktop ?? false,
    ),
  );

  const importWorker = $derived(
    worker && canPreviewImport(worker) ? worker : (overview.ownWorkers.find(canPreviewImport) ?? worker),
  );

  const ready = $derived(overview.connection === "live" && setupAgentReady(worker, worker && models.of(worker.id)));

  usePageTitle(() => ["What would you like to try?"]);
</script>

<SetupFrame centered>
  <div class="grid min-w-0 justify-items-start gap-5">
    <img src={applicationIcon} alt="" width="48" height="48" class="size-12" />
    <div class="grid gap-3">
      <h1 class="text-3xl font-semibold tracking-tight text-balance">What would you like to try?</h1>
      <p class="text-base/6 text-pretty text-muted">Preview a result with sample data. No setup needed.</p>
    </div>
    <nav aria-label="Preview an example" class="w-full divide-y divide-divider border-y border-divider">
      {#each examples as task (task.id)}
        <a
          href={taskHref(task.id)}
          class="group flex min-h-14 items-center gap-3 py-3 text-base/6 font-medium focus-ring hover:text-action"
        >
          <Icon name={task.icon} class="shrink-0 text-muted group-hover:text-action" />
          <span class="min-w-0 flex-1 text-pretty">{task.title}</span>
          <Icon name="chevron-right" class="shrink-0 text-muted group-hover:text-action" />
        </a>
      {/each}
    </nav>
    <div class="flex flex-wrap items-center gap-2">
      <ButtonLink href="/explore">Explore Canopy</ButtonLink>
      <ButtonLink href="/setup" variant={ready ? "ghost" : "secondary"}>Set up Canopy</ButtonLink>
      <Button variant="ghost" onclick={() => devicePreferences.setView({ onboardingSkipped: true })}>
        {ready ? "Start a thread" : "Skip introduction"}
      </Button>
      <TipMenu onhide={() => devicePreferences.setView({ onboardingSkipped: true })} />
    </div>
  </div>
  {#if importWorker && canPreviewImport(importWorker) && capabilities?.supports("/settings/import") !== false}
    <div class="border-t border-divider pt-5">
      <SetupImport worker={importWorker} />
    </div>
  {/if}
</SetupFrame>
