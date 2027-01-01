<script lang="ts">
  import Select from "#lib/shared/ui/Select.svelte";
  import type { Method } from "./setup.svelte.ts";

  let { value, choose }: { value: Method; choose: (method: Method) => void } = $props();

  const methods = [
    {
      value: "sources",
      label: "Web sources",
      icon: "globe-alt",
      description: "Collect evidence from published sources. A second agent checks the findings.",
    },
    {
      value: "measure",
      label: "Experiment",
      icon: "flask",
      description: "Use a script in your Git project to compare results with a baseline.",
    },
    {
      value: "scenario",
      label: "Scenario file",
      icon: "document-text",
      description: "Run an experiment with the models and limits in your file.",
    },
  ] as const;
</script>

<Select
  inline
  aria-label="Research method"
  name="method"
  {value}
  options={methods}
  onchange={(next) => {
    const method = methods.find((entry) => entry.value === next);
    if (method) choose(method.value);
  }}
/>
