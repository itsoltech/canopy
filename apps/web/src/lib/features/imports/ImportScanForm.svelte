<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { SelectOption } from "#lib/shared/ui/listbox.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import type { ImportState } from "./import-state.svelte.ts";

  let {
    imports,
    worker,
    options,
    pickWorker,
    awaitingPreview,
    cannotScan,
    addingProjects,
  }: {
    imports: ImportState;
    worker: ui.Worker | undefined;
    options: SelectOption[];
    pickWorker: (id: string) => void;
    awaitingPreview: boolean;
    cannotScan: boolean;
    addingProjects: boolean;
  } = $props();

  let draft = $state<string>();
  let original = $state("");
  const saved = $derived(worker?.importClaudeConfigDirs.join("\n") ?? "");

  const paths = $derived([
    ...new Set(
      (draft ?? saved)
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ]);

  const changed = $derived(!!worker?.customImportDirectories && paths.join("\n") !== saved);
  const conflict = $derived(changed && original !== saved);
  const busy = $derived(imports.scanning || imports.starting || awaitingPreview || addingProjects);

  function edit(value: string) {
    if (draft === undefined || !changed) original = saved;
    draft = value;
  }

  async function scan() {
    if (conflict) return;

    const update =
      changed && worker ? { claudeConfigDirs: paths, expectedConfigVersion: worker.configVersion } : undefined;

    await imports.runScan({ directories: update });

    if (!imports.error) draft = undefined;
  }
</script>

<div class="grid min-w-0 gap-3 px-4 py-3">
  <div class="min-w-0 sm:max-w-72">
    <Select
      name="importWorker"
      aria-label="Worker"
      placeholder="Choose a worker"
      {options}
      value={imports.workerId}
      disabled={imports.starting || addingProjects}
      onchange={pickWorker}
    />
  </div>
  {#if worker?.customImportDirectories}
    <Disclosure summaryClass="text-base/6 text-ink sm:text-sm/6">
      {#snippet summary()}Additional Claude directories <code>(CLAUDE_CONFIG_DIR)</code>{/snippet}
      <div class="grid gap-2 pt-2">
        <Field label="Directories on this worker" description="Enter one absolute path or ~/ path per line.">
          <Textarea
            name="claudeImportDirectories"
            rows={2}
            placeholder="~/.claude-work"
            autocomplete="off"
            spellcheck="false"
            class="font-mono"
            disabled={busy}
            value={draft ?? saved}
            oninput={(event) => edit(event.currentTarget.value)}
          />
        </Field>
        {#if conflict}
          <div class="flex flex-wrap items-center gap-2 text-sm text-muted" role="status">
            These directories changed while you were editing.
            <Button size="sm" onclick={() => (draft = undefined)}>Reload directories</Button>
          </div>
        {/if}
      </div>
    </Disclosure>
  {:else if worker?.owned && worker.online && worker.cliImport && !worker.revokedAt}
    <p class="text-sm text-muted">Update this worker to add Claude configuration directories.</p>
  {/if}
  <div>
    <Button
      variant={imports.scan && !changed ? "secondary" : "primary"}
      icon="magnifying-glass"
      loading={imports.scanning || awaitingPreview}
      disabled={cannotScan || imports.starting || addingProjects || conflict}
      onclick={scan}
    >
      {changed ? "Save and scan" : imports.scan || imports.error ? "Scan again" : "Scan"}
    </Button>
  </div>
</div>
