<script lang="ts">
  import { beforeNavigate } from "$app/navigation";
  import { page } from "$app/state";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import { pluginInput } from "./input.svelte.ts";
  import { pluginEnabled } from "./execution.ts";
  import PluginSurface from "./PluginSurface.svelte";

  beforeNavigate(() => {
    pluginInput.stop();
    pluginInput.panel = undefined;
  });

  $effect(() => () => {
    pluginInput.stop();
    pluginInput.panel = undefined;
  });

  $effect(() => {
    const current = pluginInput.active ?? pluginInput.pending;

    if (current && !pluginEnabled(current.plugin)) pluginInput.stop();

    if (pluginInput.panel && !pluginEnabled(pluginInput.panel.plugin)) pluginInput.panel = undefined;
  });

  $effect(() => {
    if (page.shallow?.url.pathname.startsWith("/settings")) pluginInput.stop();
  });
</script>

<svelte:window onkeydown={pluginInput.keydown} onblur={() => pluginInput.stop()} />
<svelte:document onvisibilitychange={() => document.hidden && pluginInput.stop()} />

<Dialog
  bind:open={() => pluginInput.pending !== undefined, (open) => !open && pluginInput.stop()}
  title="Start interactive plugin?"
>
  {#if pluginInput.pending}
    <p class="text-base/6 text-pretty text-muted sm:text-sm/5">
      {pluginInput.pending.plugin.manifest.name} will receive pointer movement and clicks in this window while it is active.
      Press Escape or select Stop to return to Canopy.
    </p>
  {/if}
  {#snippet footer()}
    <DialogActions>
      <Button variant="secondary" onclick={() => pluginInput.stop()}>Cancel</Button>
      <Button onclick={() => pluginInput.start()}>Start</Button>
    </DialogActions>
  {/snippet}
</Dialog>

<Dialog
  bind:open={
    () => pluginInput.panel !== undefined,
    (open) => {
      if (!open) pluginInput.panel = undefined;
    }
  }
  title={pluginInput.panel
    ? `${pluginInput.panel.plugin.manifest.name} · ${pluginInput.panel.command.title}`
    : "Plugin"}
>
  {#if pluginInput.panel}
    {#key pluginInput.panel}
      <PluginSurface
        plugin={pluginInput.panel.plugin}
        render={pluginInput.panel.command.run}
        activity={pluginInput.panel.command.activity}
        model={{}}
        eventType="command"
      />
    {/key}
  {/if}
</Dialog>

{#if pluginInput.active}
  <div
    class="fixed inset-x-4 bottom-4 z-50 mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-2 rounded-xl bg-surface px-2 py-1 text-ink ring-1 ring-divider"
  >
    <span class="min-w-0 truncate px-1 text-sm" role="status">{pluginInput.active.plugin.manifest.name}</span>
    <Button size="sm" variant="ghost" onclick={() => (pluginInput.muted = !pluginInput.muted)}
      >{pluginInput.muted ? "Unmute" : "Mute"}</Button
    >
    <Button size="sm" variant="secondary" onclick={() => pluginInput.stop()}>Stop</Button>
  </div>
{/if}
