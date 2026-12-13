<script lang="ts">
  import { untrack } from "svelte";
  import { formatSize } from "@canopy/domain";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import ViewActions from "../ViewActions.svelte";
  import Viewport from "../Viewport.svelte";
  import { cachedModel, rememberModel } from "../load.ts";
  import { ModelLimit } from "../geometry.ts";
  import type { Axis } from "../viewer.ts";
  import type { PreviewProps } from "../props.ts";
  import { directScene } from "./direct.ts";
  import { mountScene } from "./viewer.ts";
  import { importScene } from "./import.ts";
  import { ModelTransferError, sceneBytes, resources } from "./resources.ts";
  import type { Appearance, SceneFormat, SceneViewer, Playback } from "./types.ts";
  import SceneTree from "./SceneTree.svelte";
  import Lighting from "./Lighting.svelte";
  import AnimationBar from "./AnimationBar.svelte";

  let {
    target,
    file,
    src,
    format,
    draft,
    inline = false,
    command,
    change,
    onpanel,
    class: className,
  }: PreviewProps<SceneFormat> = $props();

  let canvas = $state<HTMLCanvasElement>();
  let width = $state(0);
  let height = $state(0);
  let viewer = $state.raw<SceneViewer>();
  let axes = $state.raw<Axis[]>([]);
  let error = $state("");
  let notice = $state("");
  let warning = $state("");
  let player = $state.raw<Playback>({ clip: 0, playing: false, time: 0, speed: 1, loop: true });

  let options = $state.raw<Appearance>({
    surface: "material",
    lighting: true,
    rig: false,
    studio: true,
    shadows: false,
    intensity: 1,
    selected: 0,
    isolate: false,
    hidden: [],
  });

  const info = $derived(viewer?.info);
  const selected = $derived(info?.nodes[options.selected - 1]);

  const surfaces = $derived([
    { value: "material", label: "Materials" },
    { value: "solid", label: "Solid" },
    { value: "wire", label: "Wireframe" },
    ...(info?.bones ? [{ value: "weights", label: "Weights" }] : []),
  ]);

  const graphics = "3D graphics are unavailable. Enable hardware acceleration or open the file in a 3D app.";

  function update(patch: Partial<Appearance>) {
    options = { ...options, ...patch };
  }

  function select(id: number) {
    update({ selected: id, isolate: !!id && options.isolate });
  }

  function surface(value: string) {
    if (value === "material" || value === "solid" || value === "wire" || value === "weights")
      update({ surface: value, rig: value === "weights" || options.rig });
  }

  $effect(() => {
    if (!canvas) return;
    const source = target;
    const model = file;
    const path = src;
    const type = format;
    const text = draft;
    const controller = new AbortController();
    const { signal } = controller;
    viewer = undefined;
    warning = error = notice = "";
    const lost = () => (error = graphics);
    canvas.addEventListener("webglcontextlost", lost, { signal });
    let started = false;
    void mountScene(
      canvas,
      async (renderer) => {
        started = true;
        // Native reads have their own per-range deadlines, including on WebViews without AbortSignal.any.
        const reading = model.readResource ? signal : AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
        const cached = text === undefined && cachedModel(source, model);
        const bytes = cached instanceof Uint8Array ? cached : await sceneBytes(model, path, text, reading);
        const data = await importScene(type, bytes, resources(source, model, reading, bytes.length), renderer, reading);

        if (!signal.aborted) {
          if (text === undefined && !cached) rememberModel(source, model, bytes);
          warning = data.warnings.join(" ");
        }

        return data;
      },
      {
        axes: (value) => (axes = value),
        playback: (value) => (player = value),
        select,
      },
      signal,
    )
      .then((instance) => {
        if (!signal.aborted) viewer = instance;
      })
      .catch((cause) => {
        if (signal.aborted || error) return;

        if (!started) error = graphics;
        else if (cause instanceof ModelLimit)
          error = "This scene exceeds the preview limit. Try a smaller model or lower-resolution textures.";
        else if (cause instanceof ModelTransferError)
          error = "Could not load the scene. Check the model and its linked files.";
        else error = "Could not open this scene. Check its linked files or export a self-contained GLB.";
      });

    return () => controller.abort();
  });

  $effect(() => viewer?.resize(width, height));

  $effect(() => viewer?.appearance(options));

  let previous: SceneViewer | undefined;

  $effect(() => {
    const instance = viewer;
    const current = command;
    const delta = change;

    if (!instance || !current) return;
    untrack(() => {
      const live = previous === instance;
      const result = directScene(instance, options, live && delta ? delta : current, live);
      options = result.next;
      notice = result.notice;
      previous = instance;
    });
  });
</script>

<figure
  class={[
    "@container flex min-w-0 flex-col overflow-auto bg-panel text-ink",
    "h-full",
    !inline && "min-h-[22rem]",
    className,
  ]}
>
  {#if viewer && info && !error}
    <div
      class="flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 px-2 py-2 text-sm sm:text-(length:--type-compact)"
    >
      <SceneTree {viewer} {options} {update} {select} />
      <Select inline aria-label="Model view" options={surfaces} value={options.surface} onchange={surface} />
      {#if info.bones}
        <label class="flex items-center gap-1.5"
          >Rig
          <Switch name="rig" label="Show rig" size="sm" checked={options.rig} onchange={(rig) => update({ rig })} />
        </label>
      {/if}
      <div class="flex items-center gap-1 pointer-coarse:gap-3">
        <Lighting {options} {update} />
        {#if onpanel}
          <IconButton size="sm" label="Open 3D side panel" icon="panel-right" onclick={onpanel} />
        {/if}
      </div>
    </div>
  {/if}
  <Viewport bind:canvas bind:width bind:height {axes} {viewer} {inline} ready={!!viewer} {error}>
    <div class="absolute right-2 bottom-2 rounded-lg bg-panel/85"><ViewActions {viewer} /></div>
    {#if options.surface === "weights"}
      <div
        class="pointer-events-none absolute top-1 left-3 flex max-w-[90%] items-center gap-2 rounded-md bg-panel/90 px-1 text-xs text-muted"
      >
        <span class="truncate">{selected?.bone ? selected.name : "Strongest weight"}</span>
        0<span class="weights h-1.5 w-16 shrink-0 rounded-full"></span>1
      </div>
    {/if}
  </Viewport>
  {#if viewer && info && !error}
    {#if notice || warning}
      <p role="status" class="px-3 text-xs text-muted">{[warning, notice].join(" ")}</p>
    {/if}
    <figcaption class="flex shrink-0 items-center justify-between gap-3 px-3 py-2 text-xs text-muted tabular-nums">
      <span class="min-w-0 truncate" title={selected?.name}>
        {#if selected}
          {options.isolate ? "Isolated · " : ""}{selected.name}
        {:else}
          {info.triangles.toLocaleString()} {info.triangles === 1 ? "triangle" : "triangles"}
        {/if}
      </span>
      <span class="shrink-0"
        >{info.bones ? info.bones + (info.bones === 1 ? " bone · " : " bones · ") : ""}{formatSize(file.size)}</span
      >
    </figcaption>
    {#if info.clips.length}
      <AnimationBar {viewer} {player} />
    {/if}
  {/if}
</figure>

<style>
  /* Match the five sRGB stops of the skin weight shader. */
  .weights {
    background: linear-gradient(to right, #24378f, #00cbff, #38ed7c, #ffec19, #ff3519);
  }
</style>
