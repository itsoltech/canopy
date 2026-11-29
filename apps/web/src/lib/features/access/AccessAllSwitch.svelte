<script lang="ts">
  import Switch from "#lib/shared/ui/Switch.svelte";

  let {
    noun,
    checked,
    disabled = false,
    onchange,
  }: {
    noun: string;
    checked: boolean;
    disabled?: boolean;
    onchange: (checked: boolean) => void;
  } = $props();

  const id = $props.id();
  let selection = $state(false);

  $effect(() => {
    if (!disabled) selection = checked;
  });
</script>

<div class="flex shrink-0 items-center gap-3 border-b border-zinc-950/5 px-3 py-2 dark:border-white/8">
  <div class="min-w-0 flex-1">
    <p class="text-base/6 font-medium text-zinc-950 sm:text-sm/5 dark:text-white">All {noun}</p>
    <p class="text-sm/5 text-zinc-500 sm:text-xs/4 dark:text-zinc-400">Includes {noun} added later.</p>
  </div>
  <Switch name="{id}-all" label="All {noun}" {disabled} bind:checked={selection} {onchange} />
</div>
