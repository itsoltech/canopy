<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { page } from "$app/state";
  import type { ui } from "@canopy/contracts";
  import { importRunActions } from "@canopy/domain/import-look";
  import { ImportRunsState } from "#lib/features/imports/import-runs.svelte.ts";
  import { canPreviewImport, importPreviewHref } from "#lib/features/imports/import-suggestion.ts";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";

  let { worker, inSetup = false }: { worker: ui.Worker | undefined; inSetup?: boolean } = $props();
  const id = $props.id();
  const imports = new ImportRunsState(() => {});
  const available = $derived(worker && canPreviewImport(worker));

  $effect(() => {
    // Reload the outcome when the owner returns to setup from the preview.
    if (inSetup && available && page.shallow?.url.pathname !== "/settings/import") untrack(() => void imports.load());
  });

  onDestroy(() => imports.stop());

  const run = $derived(imports.runs.find((item) => item.workerId === worker?.id));

  const status = $derived.by(() => {
    if (!run) return "";

    if (run.status === "running") return "Importing…";

    if (run.status === "paused") return "Import paused";

    if (run.status === "failed") return "Import failed";

    if (run.status === "completed")
      return importRunActions(run).failed ? "Some items failed to import" : "Import complete";

    return "";
  });
</script>

<section aria-labelledby={id} class="grid min-w-0 justify-items-start gap-3">
  <div class="grid gap-1">
    <h2 {id} class="text-base/7 font-semibold">Import from your agents</h2>
    <p class="text-base/6 text-muted sm:text-sm/6">
      {#if worker && available}
        Import threads and settings from your agents on “{worker.name}”. You can also add T3 Code projects and skills
        from <code>~/.agents/skills</code>.
        {#if worker.customImportDirectories}Add other Claude directories in the preview.{/if}
        You can also import later in Settings → Import.
      {:else if worker?.online && !worker.owned}
        Choose a worker you own to preview its agent history and skills.
      {:else if worker?.online}
        Update “{worker.name}” or choose another worker to preview its threads, skills and instructions.
      {:else}
        Connect the computer where you use your agents to preview their threads, skills and instructions.
      {/if}
    </p>
  </div>
  {#if worker && available}
    <div class="flex flex-wrap items-center gap-2">
      <ButtonLink href={importPreviewHref(worker.id)}>Preview import</ButtonLink>
      {#if run}
        <ButtonLink href={`/settings/import?worker=${encodeURIComponent(worker.id)}#topic-activity`} variant="ghost">
          View import activity
        </ButtonLink>
        {#if status}
          <span class="text-sm text-muted" role="status">{status}</span>
        {/if}
      {/if}
    </div>
  {/if}
</section>
