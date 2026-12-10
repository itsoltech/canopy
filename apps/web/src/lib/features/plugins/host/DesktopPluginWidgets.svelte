<script lang="ts">
  import { onMount } from "svelte";
  import { maxDesktopPluginWidgets, type DesktopBridge, type DesktopPluginWidgetFrame } from "@canopy/ui/desktop";
  import { pluginInstallations } from "../installation/state.svelte.ts";
  import DesktopPluginWidget from "./DesktopPluginWidget.svelte";

  let { enabled }: { enabled: boolean } = $props();
  let bridge = $state.raw<DesktopBridge["pluginWidgets"]>();
  let pageActive = $state(false);
  const frames = new Map<string, DesktopPluginWidgetFrame>();
  let sending = false;
  let dirty = false;

  const widgets = $derived(
    enabled && pageActive && bridge
      ? pluginInstallations.backgroundApproved
          .flatMap((plugin) => {
            const widget = plugin.manifest.contributions.desktopWidget;

            return widget && pluginInstallations.widgetPlacementFor(plugin).enabled ? [{ plugin, widget }] : [];
          })
          .slice(0, maxDesktopPluginWidgets)
      : [],
  );

  onMount(() => {
    const native = window.canopyDesktop?.pluginWidgets;

    if (!native) return;
    bridge = native;
    pageActive = true;

    const hide = () => {
      pageActive = false;
      frames.clear();
      dirty = false;
      void native.setFrames([]).catch(() => {});
    };

    const show = () => {
      pageActive = true;
    };

    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);

    return () => {
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      hide();
      bridge = undefined;
    };
  });

  async function flush() {
    const native = bridge;

    try {
      while (native && bridge === native && dirty) {
        dirty = false;
        await native.setFrames([...frames.values()]).catch(() => {});
      }
    } finally {
      sending = false;
    }
  }

  function publish(id: string, frame: DesktopPluginWidgetFrame | undefined) {
    if (!pageActive || (frame && !enabled)) return;
    const prior = frames.get(id);

    if (prior?.png === frame?.png && prior?.placement === frame?.placement) return;

    if (frame) frames.set(id, frame);
    else frames.delete(id);
    dirty = true;

    if (sending || !bridge) return;
    sending = true;
    queueMicrotask(() => void flush());
  }
</script>

{#each widgets as { plugin, widget } (plugin)}
  <DesktopPluginWidget {plugin} {widget} {publish} />
{/each}
