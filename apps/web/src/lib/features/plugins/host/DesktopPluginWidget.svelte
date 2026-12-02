<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import {
    PLUGIN_ACTIVITY_EVENT,
    type PluginActivityState,
    type PluginDesktopWidget,
  } from "@canopy/domain/plugin-package";
  import type { JsonObject } from "@canopy/domain/json";
  import { desktopPluginWidgetSize, type DesktopPluginWidgetFrame } from "@canopy/ui/desktop";
  import { appearanceState } from "#lib/features/settings/appearance-state.svelte.ts";
  import { schemeOf } from "#lib/features/settings/appearance.ts";
  import { motionPreferences } from "#lib/shared/ui/motion-preferences.svelte.ts";
  import { parsePluginView, type PluginScene } from "../contract.ts";
  import { pluginInstallations, type PluginPackage } from "../installation/state.svelte.ts";
  import { mountWidgetCanvas } from "../render/widget-canvas.ts";
  import { usePluginActivity } from "./activity.svelte.ts";
  import { useWorkActivity } from "./work-activity.svelte.ts";
  import { pluginAssets, pluginModel, usePluginExecution } from "./execution.ts";

  let {
    plugin,
    widget,
    publish,
  }: {
    plugin: PluginPackage;
    widget: PluginDesktopWidget;
    publish: (id: string, frame: DesktopPluginWidgetFrame | undefined) => void;
  } = $props();

  const activity = usePluginActivity();
  const systemDark = new MediaQuery("(prefers-color-scheme: dark)");
  const scheme = $derived(appearanceState.preview?.mode ?? schemeOf(appearanceState.values));
  const dark = $derived(scheme === "dark" || (scheme === "system" && systemDark.current));
  const reduced = $derived(motionPreferences.reduced || motionPreferences.disabled);
  const subscribed = $derived(widget.events?.includes(PLUGIN_ACTIVITY_EVENT) ?? false);
  const assets = $derived(pluginAssets(plugin));
  let scene = $state.raw<PluginScene>();
  let png = $state<string>();
  let session = $state.raw<ReturnType<typeof usePluginExecution>>();
  let lastActivity: PluginActivityState | undefined;
  let lastWorkActivity: JsonObject | null | undefined;

  const workActivity = useWorkActivity(
    () => widget.activity,
    () =>
      pluginInstallations.backgroundApproved.includes(plugin) && pluginInstallations.widgetPlacementFor(plugin).enabled,
  );

  $effect(() => {
    if (subscribed) return untrack(() => activity.subscribe());
  });

  onMount(() => {
    const execution = usePluginExecution(plugin, "widgets");
    session = execution;

    return () => execution.close();
  });

  $effect(() => {
    const execution = session;

    if (!execution) return;
    const state = subscribed ? activity.state : undefined;
    const snapshot = workActivity.snapshot;

    if (subscribed && !state) {
      lastActivity = undefined;
      lastWorkActivity = undefined;
      scene = undefined;

      return;
    }

    const detailChanged = lastWorkActivity !== undefined && lastWorkActivity !== snapshot;

    const event: JsonObject =
      state && state !== lastActivity
        ? { type: PLUGIN_ACTIVITY_EVENT, state }
        : { type: detailChanged ? "activity.snapshot" : "render" };

    lastActivity = state;
    lastWorkActivity = snapshot;

    const model = pluginModel(
      plugin,
      {
        target: "desktop.widget",
        width: desktopPluginWidgetSize,
        height: desktopPluginWidgetSize,
        colorScheme: dark ? "dark" : "light",
        reducedMotion: reduced,
        ...(state && { activity: state }),
        ...(snapshot !== undefined && { workActivity: snapshot }),
      },
      false,
    );

    const handler = widget.render;
    const sameActivity = workActivity.capture();
    let cancelled = false;

    void execution.call(handler, { model, event }, sameActivity).then(
      (output) => {
        if (cancelled || sameActivity?.() === false) return;

        try {
          const view = parsePluginView(output);
          scene = view.type === "Canvas" ? view.scene : undefined;
        } catch {
          scene = undefined;
        }
      },
      () => {
        if (!cancelled) scene = undefined;
      },
    );

    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    const { digest } = plugin;

    return () => publish(digest, undefined);
  });

  $effect(() => {
    const placement = pluginInstallations.widgetPlacementFor(plugin);
    const approved = pluginInstallations.backgroundApproved.includes(plugin);
    const { digest: id } = plugin;
    publish(id, png && approved && placement.enabled ? { id, png, placement } : undefined);
  });

  function attach(canvas: HTMLCanvasElement) {
    const renderer = mountWidgetCanvas(canvas, (value) => (png = value));
    $effect(() => renderer?.update(scene, assets, reduced));

    return () => renderer?.dispose();
  }
</script>

<canvas {@attach attach} hidden aria-hidden="true"></canvas>
