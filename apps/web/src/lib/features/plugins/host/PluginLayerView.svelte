<script lang="ts">
  import { untrack } from "svelte";
  import type { JsonObject } from "@canopy/domain/json";
  import { PLUGIN_ACTIVITY_EVENT, type PluginActivityState } from "@canopy/domain/plugin-package";
  import { page } from "$app/state";
  import { MediaQuery } from "svelte/reactivity";
  import { appearanceState } from "#lib/features/settings/appearance-state.svelte.ts";
  import { schemeOf } from "#lib/features/settings/appearance.ts";
  import { motionPreferences } from "#lib/shared/ui/motion-preferences.svelte.ts";
  import { parsePluginView, type PluginLayer, type PluginScene } from "../contract.ts";
  import type { PluginPackage } from "../installation/state.svelte.ts";
  import PluginCanvas from "../render/PluginCanvas.svelte";
  import { pluginAssets, pluginEnabled, pluginModel, usePluginExecution } from "./execution.ts";
  import { pluginInput } from "./input.svelte.ts";
  import { LayerAudio } from "./audio.ts";
  import { usePluginActivity } from "./activity.svelte.ts";
  import { useWorkActivity } from "./work-activity.svelte.ts";

  type LayerEvent =
    | { type: "render" }
    | { type: "activity.snapshot" }
    | { type: "click" | "move"; x: number; y: number }
    | { type: typeof PLUGIN_ACTIVITY_EVENT; state: PluginActivityState };

  let { plugin, layer }: { plugin: PluginPackage; layer: PluginLayer } = $props();

  const systemDark = new MediaQuery("(prefers-color-scheme: dark)");
  const narrowViewport = new MediaQuery("(width < 64rem)");
  const forcedColors = new MediaQuery("(forced-colors: active)");
  const scheme = $derived(appearanceState.preview?.mode ?? schemeOf(appearanceState.values));
  const dark = $derived(scheme === "dark" || (scheme === "system" && systemDark.current));
  const active = $derived(pluginInput.matches(plugin, layer));
  const activity = usePluginActivity();
  const subscribed = $derived(layer.events?.includes(PLUGIN_ACTIVITY_EVENT) ?? false);
  const workStatus = $derived(subscribed ? activity.state : undefined);
  const assets = $derived(pluginAssets(plugin));
  let root = $state<HTMLDivElement>();
  let size = $state.raw({ width: 0, height: 0 });
  let visible = $state(typeof document !== "undefined" && !document.hidden);
  let date = $state.raw(new Date());
  let scene = $state.raw<PluginScene>();
  let session: ReturnType<typeof usePluginExecution> | undefined;
  const audio = new LayerAudio();
  let revision = 0;
  let moving = false;
  let clicking = false;
  let lastMove = 0;
  let lastActivity: PluginActivityState | undefined;
  let lastWorkActivity: JsonObject | null | undefined;

  const model = $derived({
    ...size,
    target: layer.target,
    route: page.route.id ?? "",
    colorScheme: dark ? "dark" : "light",
    reducedMotion: motionPreferences.reduced || motionPreferences.disabled,
    narrowViewport: narrowViewport.current,
    calendar: { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() },
    active,
    ...(workStatus && { activity: workStatus }),
  });

  const available = $derived(visible && (!forcedColors.current || active) && size.width > 0 && size.height > 0);

  const workActivity = useWorkActivity(
    () => layer.activity,
    () => available && pluginEnabled(plugin),
  );

  function modelWithActivity(data: JsonObject, snapshot: JsonObject | null | undefined): JsonObject {
    return pluginModel(plugin, snapshot === undefined ? data : { ...data, workActivity: snapshot });
  }

  function refreshDate() {
    const now = new Date();

    if (now.toDateString() !== date.toDateString()) date = now;
  }

  $effect(() => {
    const timer = setInterval(refreshDate, 60_000);

    return () => clearInterval(timer);
  });

  $effect(() => {
    if (!root) return;

    const observer = new ResizeObserver(([entry]) => {
      if (entry)
        size = {
          width: Math.round(entry.contentRect.width),
          height: Math.round(entry.contentRect.height),
        };
    });

    observer.observe(root);

    return () => observer.disconnect();
  });

  $effect(() => {
    if (!available || !pluginEnabled(plugin)) return;
    session = usePluginExecution(plugin, "layers");

    return () => {
      revision++;
      session?.close();
      session = undefined;
      audio.close();
    };
  });

  $effect(() => {
    if (available && subscribed && pluginEnabled(plugin)) return untrack(() => activity.subscribe());
  });

  $effect(() => {
    const data = $state.snapshot(model);
    const snapshot = workActivity.snapshot;

    if (!available || (subscribed && !data.activity)) {
      revision++;
      lastActivity = undefined;
      lastWorkActivity = undefined;
      scene = undefined;

      return;
    }

    const state = data.activity;

    const detailChanged = lastWorkActivity !== undefined && lastWorkActivity !== snapshot;

    const event: LayerEvent =
      state && state !== lastActivity
        ? { type: PLUGIN_ACTIVITY_EVENT, state }
        : { type: detailChanged ? "activity.snapshot" : "render" };

    lastActivity = state;
    lastWorkActivity = snapshot;
    const input = modelWithActivity(data, snapshot);
    untrack(() => void update(input, event));
  });

  $effect(() => {
    if (!active || pluginInput.muted) audio.close();
  });

  async function update(data: JsonObject, event: LayerEvent) {
    const current = ++revision;
    const sameActivity = workActivity.capture();

    try {
      const result = await session?.call(layer.render, { model: data, event }, sameActivity);

      if (current !== revision || !pluginEnabled(plugin) || sameActivity?.() === false) return;
      const view = parsePluginView(result);

      if (view.type !== "Canvas") throw new Error("Expected a Canvas view");
      scene = view.scene;
      const asset = scene?.audio ? assets.get(scene.audio) : undefined;

      if (asset && active && !pluginInput.muted && event.type === "click") void audio.play(asset).catch(() => {});
    } catch {
      if (current === revision) {
        scene = undefined;

        if (active && event.type !== "move" && event.type !== "click") pluginInput.stop();
      }
    }
  }

  async function pointer(event: MouseEvent, type: "click" | "move") {
    if (!active || !root || clicking || (subscribed && !workStatus)) return;

    if (type === "move" && (moving || event.timeStamp - lastMove < 50)) return;

    const bounds = root.getBoundingClientRect();
    const x = event.detail === 0 && type === "click" ? 0.5 : (event.clientX - bounds.left) / bounds.width;
    const y = event.detail === 0 && type === "click" ? 0.5 : (event.clientY - bounds.top) / bounds.height;

    if (type === "click") {
      clicking = true;

      if (!pluginInput.muted) audio.prepare();
    } else {
      lastMove = event.timeStamp;
      moving = true;
    }

    try {
      const data = $state.snapshot(model);
      await update(modelWithActivity(data, workActivity.snapshot), {
        type,
        x: Math.max(0, Math.min(1, x)),
        y: Math.max(0, Math.min(1, y)),
      });
    } finally {
      if (type === "move") moving = false;
      else clicking = false;
    }
  }
</script>

<svelte:document
  onvisibilitychange={() => {
    visible = !document.hidden;
    if (visible) refreshDate();
  }}
/>

<div class="pointer-events-none absolute inset-0 isolate overflow-hidden" bind:this={root} data-plugin-layer={layer.id}>
  {#if scene && (!layer.input || layer.input === "passthrough" || active)}
    <PluginCanvas {scene} {assets} interactive={active} />
  {/if}
  {#if active}
    <button
      type="button"
      class="pointer-events-auto absolute inset-0 touch-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500"
      aria-label="Interact with {plugin.manifest.name}"
      onclick={(event) => void pointer(event, "click")}
      onpointermove={(event) => void pointer(event, "move")}
    ></button>
  {/if}
</div>
