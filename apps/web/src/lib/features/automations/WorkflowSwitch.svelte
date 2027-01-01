<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Switch from "#lib/shared/ui/Switch.svelte";

  let {
    enabled,
    disabled,
    name,
    label,
    onchange,
    class: className,
  }: {
    enabled: boolean;
    disabled: boolean;
    name: string;
    label: string;
    onchange: (value: boolean) => void;
    class?: ClassValue;
  } = $props();
</script>

<div class={["flex shrink-0 items-center gap-2 text-sm", className]}>
  <span class="w-14 text-right">{enabled ? "Enabled" : "Paused"}</span>
  <Switch {name} {label} {disabled} size="sm" bind:checked={() => enabled, onchange} />
</div>
