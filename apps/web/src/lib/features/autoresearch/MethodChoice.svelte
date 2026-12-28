<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import type { Method } from "./setup.svelte.ts";

  let {
    value,
    choose,
    class: className,
  }: { value: Method; choose: (method: Method) => void; class?: ClassValue } = $props();

  const id = $props.id();

  const methods = [
    {
      mode: "sources",
      label: "Web sources",
      icon: "globe-alt",
      description: "Review published evidence with a researcher and a reviewer.",
    },
    {
      mode: "measure",
      label: "Experiment",
      icon: "flask",
      description: "Compare measurements from your script with a baseline.",
    },
    {
      mode: "scenario",
      label: "Scenario file",
      icon: "document-text",
      description: "Run an experiment with the models and limits in your file.",
    },
  ] as const;
</script>

<div class={["grid min-w-0 grid-cols-1 gap-1.5", className]}>
  <h2 {id} class="font-medium">How should Canopy check it?</h2>
  <div role="group" aria-labelledby={id} class="grid min-w-0 grid-cols-1 gap-2 @xl:grid-cols-3">
    {#each methods as method (method.mode)}
      {@const active = method.mode === value}
      <button
        type="button"
        class={[
          "grid min-w-0 cursor-pointer grid-cols-1 content-start gap-1 rounded-lg border px-3 py-2 text-left focus-ring pointer-coarse:min-h-12",
          active ? "border-accent bg-accent/5" : "border-divider hover:bg-hover",
        ]}
        aria-label={method.label}
        aria-describedby="{id}-{method.mode}"
        aria-pressed={active}
        onclick={() => choose(method.mode)}
      >
        <span class="flex items-center gap-2 font-medium">
          <Icon name={method.icon} class={[active && "text-accent"]} />
          <span class="min-w-0 flex-1">{method.label}</span>
          <Icon name="check-circle" class={active ? "text-accent" : "invisible"} />
        </span>
        <span id="{id}-{method.mode}" class="text-sm/5 text-pretty text-muted">{method.description}</span>
      </button>
    {/each}
  </div>
</div>
