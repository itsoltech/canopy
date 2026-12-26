<script lang="ts">
  import { isTrigger } from "@canopy/domain/automations";
  import type { ClassValue } from "svelte/elements";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import FieldError from "#lib/shared/ui/FieldError.svelte";
  import { getEditor } from "./canvas.svelte.ts";
  import { names } from "@canopy/domain/automation-editor";
  import StepFields from "./fields/StepFields.svelte";
  import Output from "./Output.svelte";

  let {
    problem,
    select,
    remove,
    class: className,
  }: {
    problem: string | undefined;
    select: (id: string) => void;
    remove: () => void;
    class?: ClassValue;
  } = $props();

  const { canvas } = getEditor();
  const step = $derived(canvas.current?.data.step);
  const errorId = $props.id();
</script>

<div class={["grid min-w-0 grid-cols-1 gap-3", className]}>
  {#if step}
    <div class="flex items-center justify-between gap-2">
      <div class="min-w-0 flex-1">
        <Select
          data-guide={isTrigger(step)
            ? "workflow-trigger"
            : step.kind === "condition"
              ? "workflow-condition"
              : undefined}
          aria-label="Edit step"
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? errorId : undefined}
          inline
          value={canvas.selected}
          options={canvas.options}
          onchange={select}
        />
      </div>
      {#if !isTrigger(step)}
        <IconButton size="sm" icon="trash" label="Remove step" onclick={remove} />
      {/if}
    </div>
    <fieldset
      class="grid min-w-0 grid-cols-1 gap-3"
      aria-label={names[step.kind]}
      aria-describedby={problem ? errorId : undefined}
    >
      <FieldError message={problem} id={errorId} />
      <StepFields {step} trigger={canvas.trigger} onchange={(next) => canvas.change(next)} />
      <div class="grid gap-3 border-t border-divider pt-3">
        {#if step.kind === "condition"}
          <Output port="yes" />
          <Output port="no" />
        {:else}
          <Output port="next" />
        {/if}
        {#if canvas.nodes.length >= 40}
          <p class="text-sm/5 text-muted">This workflow has 40 steps. Remove one to add another.</p>
        {:else if canvas.nodes.length > 1}
          <p class="text-sm/5 text-muted">You can also drag between dots to connect steps.</p>
        {/if}
      </div>
    </fieldset>
  {/if}
</div>
