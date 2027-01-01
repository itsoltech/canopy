<script lang="ts">
  import type { ResearchFleet } from "@canopy/domain/autoresearch";
  import { cost } from "@canopy/domain/pool-editor";
  import type { ClassValue } from "svelte/elements";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import FileVersions from "./FileVersions.svelte";
  import type { RunSetup } from "./setup.svelte.ts";
  import Values from "./Values.svelte";

  let {
    fleet,
    setup,
    class: className,
  }: {
    fleet: ResearchFleet;
    setup: RunSetup;
    class?: ClassValue;
  } = $props();

  const pool = $derived(fleet.pool);

  const items = $derived.by(() => {
    const rows = [{ name: "Parallel trials", value: fleet.parallelism.toLocaleString() }];

    for (const place of setup.extras) {
      if (place)
        rows.push({
          name: "Additional worker",
          value: [place.worker.name, place.workspace.rootPath || place.workspace.label].filter(Boolean).join(" · "),
        });
    }

    if (pool)
      rows.push(
        { name: "Worker pool", value: pool.name || setup.pool?.name || "Selected pool" },
        { name: "Pool workers", value: pool.count.toLocaleString() },
        { name: "Estimated pool cost", value: pool.estimatedUsd ? cost(pool.estimatedUsd) : "No hourly estimate" },
        { name: "Pool cost limit", value: cost(pool.maxCostUsd) },
      );

    return rows;
  });
</script>

<section class={["grid min-w-0 grid-cols-1 gap-3 text-sm/5", className]}>
  <h3 class="font-medium">Workers and files</h3>
  <Values {items} />
  {#if fleet.inputs?.length}
    <div>
      <h4 class="font-medium">Input files</h4>
      <FileVersions files={fleet.inputs} />
    </div>
  {/if}
  {#if fleet.outputPaths.length}
    <div>
      <h4 class="font-medium">Output files</h4>
      {#each fleet.outputPaths as path (path)}<p class="font-mono text-muted select-text">{path}</p>{/each}
    </div>
  {/if}
  {#if pool}
    <p class="text-pretty text-muted">
      {#if pool.estimatedUsd}
        The pool limit covers the hourly rate for every requested worker over its full time limit.
      {:else}
        Without an hourly estimate, the limit can’t control worker charges. Check the provider’s rates.
      {/if}
      Storage and transfer can cost extra. Model costs have a separate budget.
    </p>
    <Alert tone="warning" title="Start only with a trusted worker pool">
      Starting the experiment lets Canopy copy committed files and selected inputs to the pool workers. They also
      receive the pool’s agent credentials. Keep the validated commit at Git HEAD on the permanent primary worker.
    </Alert>
  {/if}
</section>
