<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import type { Method } from "./setup.svelte.ts";

  let {
    value,
    choose,
    class: className,
  }: { value: Method; choose: (method: Method) => void; class?: ClassValue } = $props();

  const methods = [
    { mode: "sources", label: "Web sources", icon: "globe-alt" },
    { mode: "measure", label: "Experiment", icon: "flask" },
    { mode: "scenario", label: "Scenario file", icon: "document-text" },
  ] as const;

  const descriptions = {
    sources: "Check hypotheses against published evidence. A separate thread reviews the sources.",
    measure: "Use a script in your project to measure proposals against a baseline.",
    scenario: "Run an existing scenario on your worker. The file sets the models, measurements and limits.",
  };
</script>

<div class={["grid min-w-0 grid-cols-1 gap-2", className]}>
  <div role="group" aria-label="Research method" class="grid min-w-0 grid-cols-1 gap-2 @xl:grid-cols-3">
    {#each methods as method (method.mode)}
      {@const active = method.mode === value}
      <button
        type="button"
        class={[
          "flex min-w-0 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-left font-medium focus-ring pointer-coarse:min-h-12",
          active ? "border-accent bg-accent/5" : "border-divider hover:bg-hover",
        ]}
        aria-pressed={active}
        onclick={() => choose(method.mode)}
      >
        <Icon name={method.icon} class={[active && "text-accent"]} />
        <span class="min-w-0 flex-1">{method.label}</span>
        <Icon name="check-circle" class={active ? "text-accent" : "invisible"} />
      </button>
    {/each}
  </div>
  <p class="text-sm/5 text-pretty text-muted">{descriptions[value]}</p>
</div>
