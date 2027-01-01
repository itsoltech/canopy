<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Popover from "#lib/shared/ui/Popover.svelte";
  import type { PrintProject } from "./print-project.ts";

  let { project, class: className }: { project: PrintProject; class?: ClassValue } = $props();

  const rows = $derived([
    ["Printer", project.printer || project.preset],
    ["Printer preset", project.printer && project.printer !== project.preset && project.preset],
    ["Nozzle", project.nozzle.map((n) => n.toLocaleString() + " mm").join(", ")],
    ["Process", project.process],
    ["Layer height", project.layer && project.layer.toLocaleString() + " mm"],
    ["Build plate", project.bed],
    [
      "Print area",
      project.area && project.area.width.toLocaleString() + " × " + project.area.height.toLocaleString() + " mm",
    ],
  ]);
</script>

<Popover label="Print profile" sheet class={["w-80 max-w-[calc(100vw-1rem)]", className]}>
  {#snippet trigger(props)}
    <Button {...props} variant="ghost" size="sm">View profile</Button>
  {/snippet}
  <dl class="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-2 p-3 text-sm wrap-anywhere tabular-nums">
    {#each rows as [label, value]}
      {#if value}
        <dt class="text-muted">{label}</dt>
        <dd>{value}</dd>
      {/if}
    {/each}
    {#each project.filaments as filament, index}
      <dt class="text-muted">Filament{project.filaments.length > 1 ? " " + (index + 1).toLocaleString() : ""}</dt>
      <dd>
        {filament.name || filament.type}
        {#if filament.color}
          <div class="flex items-center gap-1.5 text-muted">
            <span class="size-3 rounded-full ring-1 ring-divider" style:background-color={filament.color}></span>
            {filament.color}
          </div>
        {/if}
      </dd>
    {/each}
    {#each project.plates as plate}
      <dt class="text-muted">Plate {plate.id.toLocaleString()}</dt>
      <dd>
        {plate.name}
        <div class="text-muted">
          {plate.items.length === 1 ? "1 object" : plate.items.length.toLocaleString() + " objects"}
        </div>
      </dd>
    {/each}
  </dl>
</Popover>
