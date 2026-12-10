<script lang="ts">
  import { serverMigrationCopy as copy } from "@canopy/ui/server-migration";
  import type { ServerSqliteMigration } from "#lib/shared/server-sqlite-migration.ts";
  import { requestJson } from "#lib/shared/http.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";

  let { migration, refresh }: { migration: ServerSqliteMigration; refresh: () => Promise<boolean> } = $props();
  let saving = $state(false);
  let failed = $state(false);

  async function accept() {
    if (saving) return;
    saving = true;
    failed = false;

    try {
      await requestJson("POST", "/api/server-sqlite-migration", { installationId: migration.installationId });

      if (await refresh()) return;
    } catch {
      // Keep the notice and allow the same acknowledgement to be retried.
    }

    failed = true;
    saving = false;
  }
</script>

<main class="grid min-h-0 flex-1 scroll-stable overflow-y-auto bg-canvas text-ink">
  <article
    class="mx-auto my-auto grid w-full max-w-2xl gap-5 px-5 py-8 sm:px-10 sm:py-12"
    aria-labelledby="migration-title"
  >
    <div>
      <h1 id="migration-title" class="text-2xl font-semibold tracking-tight text-balance">
        {copy.title}
      </h1>
      <p class="mt-2 text-base/6 text-pretty text-muted sm:text-sm/6">
        {copy.summary}
      </p>
    </div>
    <div>
      <p class="text-sm font-medium">
        {migration.docker ? copy.dockerDirectoryLabel : copy.directoryLabel}
      </p>
      <code class="mt-2 block rounded-lg bg-panel px-3 py-2 font-mono text-sm wrap-anywhere select-all"
        >{migration.databaseDirectory}</code
      >
    </div>
    {#if migration.docker}
      <Alert tone="warning">{copy.dockerWarning}</Alert>
      <p class="text-base/6 sm:text-sm/6">{copy.dockerMountCheck}</p>
      <ol class="list-decimal space-y-2 pl-5 text-base/6 sm:text-sm/6">
        {#each copy.dockerSteps as step (step)}<li>{step}</li>{/each}
      </ol>
    {:else}
      <p class="text-base/6 sm:text-sm/6">{copy.backup}</p>
    {/if}
    <div class="grid justify-items-start gap-3">
      {#if failed}<Alert tone="error">{copy.saveError}</Alert>{/if}
      <Button variant="primary" loading={saving} onclick={accept}>{copy.accept}</Button>
    </div>
  </article>
</main>
