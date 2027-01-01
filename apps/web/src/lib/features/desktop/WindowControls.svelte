<script lang="ts">
  import type { DesktopWindowControl } from "@canopy/ui/desktop";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";

  /**
   * Minimize, maximize / restore and close on Windows and Linux, where the window has no native title bar
   * (docs/desktop.md). Drawn with the palette tokens, so they follow Appearance; macOS keeps its traffic lights.
   * Headers that reach the window's right edge reserve `--window-controls-width` (routes/layout.css).
   */
  let { control }: { control: (action: DesktopWindowControl) => Promise<void> } = $props();

  let maximized = $state(false);

  $effect(() => {
    const bridge = window.canopyDesktop;

    if (!bridge) return;
    let received = false;

    const unsubscribe = bridge.onWindowState((state) => {
      received = true;
      maximized = state.maximized === true;
    });

    void bridge
      .windowState()
      .then((state) => {
        if (!received) maximized = state.maximized === true;
      })
      .catch(() => {
        /* Shell is closing. */
      });

    return unsubscribe;
  });

  const buttons = $derived<{ action: DesktopWindowControl; label: string }[]>([
    { action: "minimize", label: "Minimize" },
    { action: "toggle-maximize", label: maximized ? "Restore" : "Maximize" },
    { action: "close", label: "Close" },
  ]);
</script>

<!-- After the app in the DOM and `no-drag`, so the buttons take clicks over a header's drag region. -->
<div
  class="window-controls fixed top-0 right-0 z-50 flex h-(--app-bar-height) before:pointer-events-none before:absolute before:h-4 before:w-px before:self-center before:bg-divider [[data-window-fullscreen]_&]:hidden"
  role="group"
  aria-label="Window"
>
  {#each buttons as button (button.action)}
    <button
      type="button"
      class={[
        "grid w-(--window-control-width) place-items-center text-icon-muted focus-ring focus-visible:-outline-offset-2",
        button.action === "close"
          ? "hover:bg-rose-600 hover:text-white active:bg-rose-700"
          : "hover:bg-zinc-950/5 hover:text-icon-emphasis active:bg-zinc-950/10 dark:hover:bg-white/10 dark:active:bg-white/15",
      ]}
      aria-label={button.label}
      onclick={() => void control(button.action).catch(() => undefined)}
      {@attach tooltip(button.label, { placement: "bottom" })}
    >
      {#if button.action === "toggle-maximize"}
        <span class="window-frame relative size-2.5" class:maximized aria-hidden="true"></span>
      {:else}
        <Icon name={button.action === "close" ? "x-mark" : "minus"} size="md" tone="inherit" />
      {/if}
    </button>
  {/each}
</div>

<style>
  .window-controls {
    -webkit-app-region: no-drag;
  }

  /* The same frame shrinks into the front window of the Restore glyph. */
  .window-frame::before,
  .window-frame::after {
    content: "";
    position: absolute;
    inset: 0;
    border: 1px solid currentColor;
  }
  .window-frame::after {
    inset: 0 0 20% 20%;
    clip-path: polygon(0 0, 100% 0, 100% 100%, 75% 100%, 75% 25%, 0 25%);
    opacity: 0;
  }
  .window-frame.maximized::before {
    transform: translate(-10%, 10%) scale(0.8);
  }
  .window-frame.maximized::after {
    opacity: 1;
  }
  @media (prefers-reduced-motion: no-preference) {
    :global([data-motion="full"]) .window-frame::before {
      transition: transform var(--duration-quick) var(--ease-smooth-out);
    }
    :global([data-motion="full"]) .window-frame::after {
      transition: opacity var(--duration-quick) var(--ease-smooth-out);
    }
  }
</style>
