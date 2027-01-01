<script lang="ts">
  import { onDestroy } from "svelte";
  import type { ConversationStop } from "./conversation-stop.svelte.ts";
  import type { ClassValue } from "svelte/elements";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import { provideDensity } from "#lib/shared/ui/density.ts";

  let {
    title,
    controls,
    stop,
    passive = $bindable(false),
    class: className,
  }: {
    title: string;
    stop?: ConversationStop | undefined;
    controls: NonNullable<Window["canopyConversation"]>;
    passive?: boolean;
    class?: ClassValue;
  } = $props();

  provideDensity("overlay");

  $effect(() => controls.passClicksThrough?.(passive));

  onDestroy(() => controls.passClicksThrough?.(false));
</script>

<header
  data-conversation-bar
  class={[
    "density-overlay flex h-11 shrink-0 items-center gap-1 border-b border-divider bg-chrome pr-1.5 pl-3 [anchor-name:--toast-header]",
    className,
  ]}
>
  <h1
    class="flex min-w-0 flex-1 items-center self-stretch text-sm font-medium select-none [-webkit-app-region:drag]"
    {title}
  >
    <span class="truncate">{title}</span>
  </h1>
  {#if controls.passClicksThrough}
    {#if passive && stop}
      <IconButton icon="stop" label={stop.label} variant="primary" loading={stop.busy} onclick={stop.run} />
    {/if}
    <label class="flex shrink-0 items-center gap-2 px-2 text-xs text-muted">
      Pass clicks through
      <Switch
        name="passClicks"
        label="Pass clicks through"
        description="Send clicks below this bar to the app behind the window."
        bind:checked={passive}
        size="sm"
      />
    </label>
  {/if}
  <IconButton icon="arrows-pointing-out" label="Open in main window" onclick={() => controls.openInMain()} />
  <IconButton icon="x-mark" label="Close floating window" onclick={() => window.close()} />
</header>
