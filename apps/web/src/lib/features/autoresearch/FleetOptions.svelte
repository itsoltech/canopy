<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import { swap } from "#lib/shared/ui/motion.ts";
  import PoolOptions from "./PoolOptions.svelte";
  import RunReference from "./RunReference.svelte";
  import type { RunSetup } from "./setup.svelte.ts";

  let { setup, class: className }: { setup: RunSetup; class?: ClassValue } = $props();

  const fields = $derived(setup.fleet);
  const unavailable = $derived(fields.workspaceIds.filter((_, i) => !setup.extras[i]));

  function select(id: string, include: boolean) {
    fields.workspaceIds = include ? [...fields.workspaceIds, id] : fields.workspaceIds.filter((item) => item !== id);
    setup.limitParallelism();
  }
</script>

<section class={["grid min-w-0 grid-cols-1 gap-3 border-t border-divider pt-4", className]}>
  <h2 class="font-medium">Workers and files</h2>
  <Checkbox
    name="distributed"
    label="Add workers or save files"
    description="Run trials in parallel, share input files or keep outputs for another experiment."
    bind:checked={fields.enabled}
  />
  {#if fields.enabled}
    <div class="grid min-w-0 grid-cols-1 gap-4" in:swap>
      <div class="grid min-w-0 grid-cols-1 gap-2">
        {#if setup.worker}
          <p>Primary worker · <strong class="font-medium">{setup.worker.name}</strong></p>
          <p class="text-sm/5 text-muted">
            The primary worker always participates. Each additional worker needs the same Git commit and evaluator
            dependencies.
          </p>
          {#each setup.extraPlaces as { worker, workspace } (workspace.id)}
            {@const checked = fields.workspaceIds.includes(workspace.id)}
            {@const sameWorker = setup.extras.some((place) => place?.worker.id === worker.id)}
            {@const status = !worker.online ? "Offline" : !worker.fullAccess ? "Full access off" : "Online"}
            <Checkbox
              name="extraWorkspace"
              value={workspace.id}
              label={worker.name}
              description={[status, workspace.rootPath || workspace.label].filter(Boolean).join(" · ")}
              disabled={!checked && (!worker.online || !worker.fullAccess || sameWorker || setup.workerCount >= 8)}
              bind:checked={() => checked, (include) => select(workspace.id, include)}
            />
          {/each}
        {:else}
          <p class="text-sm/5 text-muted">Choose a primary worker to see other workers in this project.</p>
        {/if}
        {#if unavailable.length}
          <div>
            <Button
              size="sm"
              onclick={() => {
                fields.workspaceIds = fields.workspaceIds.filter((id) => !unavailable.includes(id));
                setup.limitParallelism();
              }}>Remove unavailable workspaces</Button
            >
          </div>
        {/if}
      </div>
      {#if setup.onDemand || fields.poolId}
        <PoolOptions {setup} />
      {/if}
      <Field label="Parallel trials" description="Run up to 8 trials at once, 1 per worker.">
        <Select
          name="parallelism"
          options={Array.from({ length: setup.workerCount }, (_, i) => ({
            value: String(i + 1),
            label: String(i + 1),
            disabled: !!fields.poolId && i + 1 < Number(fields.count),
          }))}
          bind:value={fields.parallelism}
        />
      </Field>
      {#if fields.reuse.length}
        <section class="grid min-w-0 grid-cols-1 gap-1">
          <h3 class="font-medium">Saved inputs</h3>
          <p class="text-sm/5 text-muted">Use the same project and primary worker as the original run.</p>
          <ul role="list" class="divide-y divide-divider text-sm/5">
            {#each setup.savedInputs as { ref, source }, i (ref)}
              <li class="flex items-center justify-between gap-2 py-1.5">
                <div class="min-w-0">
                  <p class="font-mono select-text">{ref.path}</p>
                  <RunReference
                    {source}
                    label={ref.index < 0
                      ? "Original inputs"
                      : ref.index === 0
                        ? "Baseline outputs"
                        : "Round " + ref.index.toLocaleString() + " outputs"}
                  />
                </div>
                <IconButton
                  label={`Remove “${ref.path}”`}
                  icon="x-mark"
                  size="sm"
                  onclick={() => (fields.reuse = fields.reuse.filter((_, index) => index !== i))}
                />
              </li>
            {/each}
          </ul>
        </section>
      {/if}
      <div class="grid min-w-0 grid-cols-1 items-start gap-3 @lg:grid-cols-2">
        <Field label="Input files" description="Enter 1 file per line, relative to the primary workspace." optional>
          <Textarea
            name="dataPaths"
            placeholder="data/raw.parquet"
            rows={3}
            spellcheck={false}
            bind:value={fields.dataPaths}
          />
        </Field>
        <Field
          label="Output files"
          description="Enter 1 file per line, relative to AUTORESEARCH_ARTIFACT_DIR."
          optional
        >
          <Textarea
            name="outputPaths"
            placeholder="results/weights.bin"
            rows={3}
            spellcheck={false}
            bind:value={fields.outputPaths}
          />
        </Field>
      </div>
      <p class="text-sm/5 text-muted">
        List up to 16 inputs and 16 outputs. Use exact paths without wildcards. The evaluator reads inputs from <code
          >AUTORESEARCH_DATA_DIR</code
        >. Canopy saves outputs from the last repetition of the full stage.
      </p>
    </div>
  {/if}
</section>
