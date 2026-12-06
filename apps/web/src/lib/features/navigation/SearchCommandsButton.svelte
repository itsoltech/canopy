<script lang="ts">
  import { usePalette } from "#lib/features/commands/commands.svelte.ts";
  import { keybindings } from "#lib/features/commands/keybindings.svelte.ts";
  import IconButton from "#lib/shared/ui/IconButton.svelte";

  const palette = usePalette();
</script>

{#if palette}
  <IconButton
    icon="magnifying-glass"
    label="Search and commands"
    aria-haspopup="dialog"
    tooltipOptions={{ hotkey: keybindings.get("command-palette")[0] }}
    class="lg:pointer-fine:hidden"
    onclick={() => palette.show()}
  />
{/if}
