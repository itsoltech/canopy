<script lang="ts">
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Kbd from "#lib/shared/ui/Kbd.svelte";
  import Popover from "#lib/shared/ui/Popover.svelte";

  const shortcuts = [
    ["Play or pause", "Space"],
    ["Reverse, pause, forward", "J", "K", "L"],
    ["Previous or next frame", "ArrowLeft", "ArrowRight"],
    ["First or last frame", "Home", "End"],
    ["Mark start or end", "I", "O"],
    ["Go to start or end", "Shift+I", "Shift+O"],
    ["Clear selection", "X"],
    ["Loop selection", "Shift+L"],
    ["Mute or unmute", "M"],
    ["Toggle full screen", "F"],
    ["Zoom out, zoom in, fit", "−", "=", "0"],
  ] as const;
</script>

<div class="pointer-coarse:hidden">
  <Popover label="Timeline shortcuts" placement="top-end" class="w-80 max-w-[calc(100vw-1rem)]">
    {#snippet trigger(props)}
      <IconButton {...props} icon="keyboard" size="sm" label="Show timeline shortcuts" />
    {/snippet}
    <div class="flex flex-col gap-2 p-3 text-sm text-ink">
      {#each shortcuts as [label, ...keys] (label)}
        <div class="flex items-center justify-between gap-2">
          {label}
          <span class="flex gap-1 [&_kbd]:text-ink">
            {#each keys as hotkey (hotkey)}<Kbd {hotkey} />{/each}
          </span>
        </div>
      {/each}
      <p class="border-t border-divider pt-2 text-xs text-muted">
        Press J or L again to speed up. Reverse playback is silent.
      </p>
    </div>
  </Popover>
</div>
