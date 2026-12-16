<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import SendProject from "./SendProject.svelte";
  import PrintProfile from "./PrintProfile.svelte";
  import Viewport from "./Viewport.svelte";
  import ViewActions from "./ViewActions.svelte";
  import type { PreviewProps } from "./props.ts";
  import { hasMaterials, loadMaterials } from "./static-materials.ts";
  import Select from "#lib/shared/ui/Select.svelte";
  import DrawingOverlay from "./DrawingOverlay.svelte";
  import Dimensions from "./Dimensions.svelte";
  import { drawing, projections, type Projection, type Check } from "./drawing.ts";
  import { measureSpans, type Span } from "./measure.ts";
  import { formatSize } from "@canopy/domain";
  import { MODEL_PREVIEW_BYTES } from "#lib/shared/model-preview.ts";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import type { StaticFormat, Geometry } from "./geometry.ts";
  import type { Axis, Viewer } from "./viewer.ts";
  import { loadModel, type ModelFile } from "./load.ts";

  let {
    target,
    file,
    src,
    format,
    draft,
    inline = false,
    command,
    onpanel,
    class: className,
  }: PreviewProps<StaticFormat> = $props();

  let canvas = $state<HTMLCanvasElement>();
  let viewer = $state.raw<Viewer>();
  let axes = $state.raw<Axis[]>([]);
  let error = $state("");
  let ready = $state(false);
  let mode = $state("solid");
  let lighting = $state(true);
  let dimensions = $state("");
  let model = $state.raw<Geometry>();
  const project = $derived(model?.project);
  const plate = $derived(project?.area && mode.startsWith("plate:") ? Number(mode.slice(6)) : undefined);
  const currentPlate = $derived(project?.plates.find((p) => p.id === plate));
  const unit = $derived(model?.unit || command?.unit || "");
  let projection = $state<Projection>("top");
  let width = $state(0);
  let height = $state(0);
  let chosen = $state(0);
  let spans = $state.raw<(Span | undefined)[]>();
  const empty: readonly Check[] = [];
  const checks = $derived(command?.checks ?? empty);
  const cad = $derived(mode === "cad");
  const frame = $derived(cad && model ? drawing(model, projection, width, height) : undefined);

  const selected = $derived.by(() => {
    if (!frame) return chosen;
    const { horizontal, vertical } = frame;
    const visible = (check: Check) => check.axis === horizontal.name || check.axis === vertical.name;
    const current = checks[chosen];

    return current && visible(current) ? chosen : checks.findIndex(visible);
  });

  let faces = $state("");
  const version = $derived(`${src}:${file.modelRevision}:${file.modifiedMs}:${file.size}:${file.sha256}`);
  let displayed = "";

  const messages = {
    limit: "This model is too complex to preview. Open it in a 3D app.",
    invalid: "Canopy could not read this mesh. Check the file or export it again.",
    transfer: "Could not load the model. Check the connection, then reload the file.",
    graphics: "3D graphics are unavailable. Enable hardware acceleration or open the file in a 3D app.",
  };

  function show(next: Geometry, mount: typeof import("./viewer.ts").mountViewer) {
    if (!canvas) return;
    applied = undefined;
    model = next;

    if (!viewer && project?.area && !command?.mode && !command?.view) mode = "plate:0";
    else if (mode.startsWith("plate:") && !project?.area) mode = "solid";
    else if (plate && !currentPlate) mode = "plate:0";

    if (viewer) viewer.replace(model);
    else viewer = mount(canvas, model, (value) => (axes = value));
    const number = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 6 });
    dimensions = model.dimensions.map((value) => number.format(value)).join(" × ");
    const count = (model.indices?.length ?? model.positions.length / 3) / 3;
    faces = count === 1 ? "1 triangle" : `${count.toLocaleString()} triangles`;
    ready = true;
  }

  $effect(() => {
    const revision = version;
    // An explicit refresh can retry a failed transfer of the same revision.
    const current = file;

    if (revision === displayed && draft === undefined && untrack(() => ready && !error)) return;
    const abort = new AbortController();
    ready = false;
    error = "";

    if (current.size > BigInt(MODEL_PREVIEW_BYTES)) {
      error = `This model exceeds the ${MODEL_PREVIEW_BYTES / 1024 ** 2} MB preview limit. Open it in a 3D app.`;

      return;
    }

    void Promise.all([loadModel(target, current, src, format, draft, abort.signal), import("./viewer.ts")])
      .then(([result, module]) => {
        if (abort.signal.aborted) return;

        if ("error" in result) error = messages[result.error];
        else {
          show(result, module.mountViewer);
          displayed = draft === undefined ? revision : "";
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) error = messages.graphics;
      });

    return () => abort.abort();
  });

  let applied: ModelFile | undefined;
  let materialStatus = $state("");
  const styled = $derived(model && hasMaterials(model));

  const basicViews = [
    { value: "solid", label: "Solid" },
    { value: "wire", label: "Wireframe" },
    { value: "cad", label: "CAD" },
  ];

  const views = $derived.by(() => {
    const options = styled ? [{ value: "material", label: "Materials" }, ...basicViews] : basicViews;

    if (!project?.area) return options;
    const plates = project.plates;

    if (plates.length === 1) return [{ value: "plate:0", label: "Build plate" }, ...options];

    return [
      { value: "plate:0", label: "All plates" },
      ...plates.map((p) => ({ value: "plate:" + p.id, label: "Plate " + p.id.toLocaleString(), description: p.name })),
      ...options,
    ];
  });

  const materials = $derived(mode === "material" && styled);

  $effect(() => {
    const mesh = model;
    const instance = viewer;
    const current = file;

    if (!materials || !mesh || !instance || !ready || applied === current) return;
    const abort = new AbortController();
    const source = target;
    const size = draft === undefined ? Number(current.size) : new TextEncoder().encode(draft).length;
    instance.materials(undefined);
    applied = undefined;
    materialStatus = "Loading materials…";
    void import("./scene/resources.ts")
      .then(({ resources }) => loadMaterials(mesh, resources(source, current, abort.signal, size), abort.signal))
      .then((result) => {
        if (abort.signal.aborted) {
          result?.dispose();

          return;
        }

        if (!result) {
          materialStatus = "Materials unavailable. Check the material and texture files.";

          return;
        }

        applied = current;
        instance.materials(result);
        materialStatus = result.warning;
      })
      .catch(() => {
        if (!abort.signal.aborted) materialStatus = "Could not load materials. Check the texture files.";
      });

    return () => abort.abort();
  });

  $effect(() =>
    viewer?.surface(
      mode === "wire"
        ? "wire"
        : materials
          ? lighting
            ? "material"
            : "material-unlit"
          : cad || lighting
            ? "lit"
            : "unlit",
    ),
  );

  $effect(() => {
    if (model) viewer?.plates(plate);
  });

  $effect(() => viewer?.resize(width, height, frame));

  let previous: Viewer | undefined;

  $effect(() => {
    const next = command;
    const instance = viewer;

    if (!next || !instance) return;
    untrack(() => {
      if (next.mode) mode = next.mode === "weights" || (next.mode === "material" && !styled) ? "solid" : next.mode;
      else if (next.view || next.azimuth !== undefined || next.elevation !== undefined || next.zoom !== undefined)
        mode = "solid";

      if (plate === undefined) instance.plates();

      if (next.lighting !== undefined) lighting = next.lighting;

      if (mode === "cad") {
        if (next.view && next.view !== "iso") projection = next.view;
        else if (next.mode === "cad") projection = "top";
      } else instance.move(next, previous === instance);
      previous = instance;
    });
  });

  $effect(() => {
    if (!cad) return;
    const probes = checks;
    const mesh = model;
    chosen = 0;
    spans = undefined;

    if (!mesh || !probes.length) return;
    const abort = new AbortController();
    void measureSpans(mesh, probes, abort.signal).then((result) => {
      if (!abort.signal.aborted) spans = result;
    });

    return () => abort.abort();
  });

  function select(index: number) {
    chosen = index;
    const axis = checks[index]?.axis;

    if (frame && axis !== frame.horizontal.name && axis !== frame.vertical.name)
      projection = axis === "z" ? "front" : "top";
  }

  $effect(() => {
    const element = canvas;

    if (!element) return;
    const lost = () => (error = messages.graphics);
    element.addEventListener("webglcontextlost", lost);

    return () => element.removeEventListener("webglcontextlost", lost);
  });

  onDestroy(() => viewer?.dispose());
</script>

<figure
  data-model-drawing={(cad && ready && !error) || undefined}
  class={["@container flex h-full min-w-0 flex-col bg-panel", !inline && "min-h-56", cad && "overflow-auto", className]}
>
  {#if ready && !error}
    <div class="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 @xl:gap-x-4">
      {#if styled || project?.area}
        <Select inline aria-label="Model view" bind:value={mode} options={views} />
      {:else}
        <SegmentedChoice label="Model view" bind:value={mode} options={basicViews} />
      {/if}
      {#if project}<PrintProfile {project} />{/if}
      {#if format === "3mf" && !file.readResource && draft === undefined}
        {#key version}<SendProject class="@xl:order-last" {file} {target} {src} />{/key}
      {/if}
      <div class="flex flex-auto flex-wrap items-center justify-between gap-x-4 gap-y-1">
        {#if cad}
          <Select inline aria-label="Projection" options={projections} bind:value={projection} />
        {:else}
          <label
            class="flex items-center gap-2 text-sm/5 text-ink has-disabled:text-muted sm:text-(length:--type-compact)"
          >
            Lighting
            <Switch
              name="model-lighting"
              label="Lighting"
              size="sm"
              disabled={mode === "wire"}
              checked={mode !== "wire" && lighting}
              onchange={(enabled) => (lighting = enabled)}
            />
          </label>
          <ViewActions {viewer} />
        {/if}
        {#if onpanel}
          <IconButton size="sm" label="Open 3D side panel" icon="panel-right" onclick={onpanel} />
        {/if}
      </div>
    </div>
  {/if}
  <Viewport
    bind:canvas
    bind:width
    bind:height
    axes={plate !== undefined && width - height < 128 ? [] : axes}
    {viewer}
    {inline}
    {cad}
    {ready}
    {error}
  >
    {#if frame}
      <DrawingOverlay {frame} check={checks[selected]} span={spans?.[selected]} />
    {/if}
  </Viewport>
  {#if materials && materialStatus}
    <p role="status" class="px-3 text-sm text-muted">{materialStatus}</p>
  {/if}
  {#if ready && !error && cad && model}
    <figcaption class="shrink-0">
      <Dimensions {model} plan={command} {checks} {spans} {selected} onselect={select} />
    </figcaption>
  {:else if ready && !error && project?.area && plate !== undefined}
    {@const summary = [
      currentPlate?.name,
      project.printer || project.preset,
      ...project.filaments.map((f) => f.type || f.name),
    ]
      .filter(Boolean)
      .join(" · ")}
    <figcaption class="flex items-center justify-between gap-3 px-3 py-2 text-sm text-muted tabular-nums sm:text-xs">
      <p class="min-w-0 truncate" title={summary}>{summary}</p>
      <p class="shrink-0">{project.area.width.toLocaleString()} × {project.area.height.toLocaleString()} mm</p>
    </figcaption>
  {:else if ready && !error}
    <figcaption
      class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-sm text-muted tabular-nums sm:text-xs"
    >
      <p class="min-w-0 wrap-anywhere" title="Size along X, Y and Z">{dimensions}{unit ? ` ${unit}` : ""}</p>
      <p>{faces} · {formatSize(draft === undefined ? file.size : new TextEncoder().encode(draft).length)}</p>
    </figcaption>
  {/if}
</figure>
