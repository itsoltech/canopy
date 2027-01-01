<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import StepMenu from "./StepMenu.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import { getEditor } from "./canvas.svelte.ts";
  import { canLink } from "./graph.ts";
  import { type Port } from "@canopy/domain/automation-editor";

  let {
    port,

    class: className,
  }: { port: Port; class?: ClassValue } = $props();

  const { canvas } = getEditor();

  const target = $derived(
    canvas.edges.find((e) => e.source === canvas.selected && e.sourceHandle === port)?.target ?? "",
  );

  const label = $derived(port === "next" ? "Next step" : port === "yes" ? "If yes" : "If no");

  const choices = $derived(
    canvas.options.filter((option, index) => index > 0 && canLink(canvas.edges, canvas.selected, option.value)),
  );
</script>

<div class={["grid min-w-0 gap-1.5", className]}>
  <div class="flex items-center justify-between gap-2">
    <span class="text-sm font-medium">{label}</span>
    <StepMenu id={canvas.selected} {port} insert={!!target} />
  </div>
  {#if choices.length}
    <Select
      aria-label={label}
      options={[{ value: "", label: "End here" }, ...choices]}
      value={target}
      onchange={(id) => canvas.connect(canvas.selected, port, id)}
    />
  {/if}
</div>
