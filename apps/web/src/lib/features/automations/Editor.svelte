<script lang="ts">
  import "@xyflow/svelte/dist/style.css";
  import { Background, SvelteFlow, useSvelteFlow } from "@xyflow/svelte";
  import { beforeNavigate, goto } from "$app/navigation";
  import { tick, untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import type { ui } from "@canopy/contracts";
  import { graphIssue, flowPath } from "@canopy/domain/automations";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import WorkflowSwitch from "./WorkflowSwitch.svelte";
  import { rise } from "#lib/shared/ui/motion.ts";
  import { HttpError } from "#lib/shared/http.ts";
  import { saveAutomation } from "./api.ts";
  import { Canvas, provideEditor } from "./canvas.svelte.ts";
  import { canLink } from "./graph.ts";
  import { arrangeSteps, type Draft } from "@canopy/domain/automation-editor";
  import History from "./History.svelte";
  import StepInspector from "./StepInspector.svelte";
  import { PreviewState } from "./preview-state.svelte.ts";
  import Preview from "./Preview.svelte";
  import StepEdge from "./StepEdge.svelte";
  import StepNode from "./StepNode.svelte";

  let {
    initial,
    initialMessage,
    item,
    history,
    showRuns,
    refresh,
    refreshing,
    loadProblem,
    close,
    saved,
    class: className,
  }: {
    initial: Draft;
    initialMessage?: { threadId: string; prompt: string } | undefined;
    item: ui.Automation | undefined;
    history: ui.Automation | undefined;
    showRuns: boolean;
    refresh: () => void;
    refreshing: boolean;
    loadProblem: string;
    close: () => void;
    saved: (flow: ui.Automation) => void;
    class?: ClassValue;
  } = $props();

  const canvas = new Canvas(untrack(() => initial.flow));

  // Use the ordinary insertion path so the message opens in the inspector, ready for review.
  untrack(() => {
    if (!initialMessage) return;
    canvas.add("next", "message");
    canvas.change({ kind: "message", threadId: initialMessage.threadId, prompt: initialMessage.prompt });
  });

  const preview = $derived(new PreviewState(canvas.trigger));
  const controls = useSvelteFlow();
  const fitOptions = { maxZoom: 1.1, padding: { x: 20, top: 22, bottom: 78 }, minZoom: 0.1 };
  const edgeTypes = { default: StepEdge };
  const nodeTypes = { step: StepNode };
  let name = $state(untrack(() => initial.name));
  let enabled = $state(untrack(() => item?.enabled ?? false));
  let panel = $state(untrack(() => (showRuns ? "runs" : "step")));
  let saving = $state(false);
  let failure = $state<{ message: string; draft: string }>();

  const error = $derived(
    failure && failure.draft === JSON.stringify([name, enabled, canvas.flow]) ? failure.message : "",
  );

  let discard = $state(false);
  let destination = $state<URL>();
  let leaving = false;
  const start = untrack(() => JSON.stringify(canvas.flow));

  const dirty = $derived(
    name !== initial.name || enabled !== (item?.enabled ?? false) || JSON.stringify(canvas.flow) !== start,
  );

  const tabs = $derived([
    { value: "step", label: "Step" },
    { value: "preview", label: "Preview" },
    ...(item ? [{ value: "runs", label: "Runs" }] : []),
  ]);

  const highlighted = $derived(new Map(flowPath(canvas.flow, preview.event).map(({ id, port }) => [id, port])));
  let checked = $state(false);
  let nameBox = $state<HTMLDivElement>();
  let workspace = $state<HTMLDivElement>();
  let details = $state<HTMLDivElement>();
  const nameError = $derived(checked && !name.trim());
  const issue = $derived(checked && !nameError ? graphIssue(canvas.flow) : undefined);

  const banner = $derived(
    nameError ? "Name this workflow before saving." : error || (!issue?.id ? issue?.message : ""),
  );

  const bannerId = $props.id();

  provideEditor({
    canvas,
    get preview() {
      return panel === "preview" ? highlighted : undefined;
    },
    get editing() {
      return panel === "step";
    },
    add(id, port, kind) {
      // Let the menu click finish bubbling through its source node before selecting the new one.
      queueMicrotask(() => {
        canvas.select(id);
        canvas.add(port, kind);
        panel = "step";
        void frameSelection();
      });
    },
  });

  beforeNavigate(({ cancel, to, willUnload }) => {
    if (leaving || (!dirty && !saving)) return;
    cancel();

    if (!saving && !willUnload && to) {
      destination = to.url;
      discard = true;
    }
  });

  function leave() {
    leaving = true;
    close();

    if (destination) void goto(destination);
  }

  async function fit() {
    await tick();
    await controls.fitView(fitOptions);
  }

  // Keep the selected step readable when the full graph would shrink to a thumbnail.
  async function frameSelection() {
    await fit();

    if (controls.getZoom() < 0.85) await focusStep();
  }

  async function focusStep() {
    await tick();
    const current = canvas.current;

    if (!current || !workspace) return;
    const { x, y, width, height } = controls.getNodesBounds([current]);

    if (!width || !height || workspace.clientWidth < 64) return;
    // Leave room for the vertical zoom controls beside the step on small screens.
    const zoom = Math.min(1, (workspace.clientWidth - 72) / width);
    const left = Math.max(56, (workspace.clientWidth - width * zoom) / 2);

    const top =
      canvas.trigger === current.data.step && canvas.nodes.length > 1
        ? 22
        : Math.max(12, (workspace.clientHeight - height * zoom - 48) / 2);

    await controls.setViewport({ x: left - x * zoom, y: top - y * zoom, zoom });
  }

  function selectStep(id: string) {
    canvas.select(id);
    panel = "step";
  }

  async function save() {
    checked = true;
    failure = undefined;

    if (nameError) {
      nameBox?.querySelector("input")?.focus();

      return;
    }

    if (issue) {
      if (issue.id) {
        selectStep(issue.id);
        await tick();
        details?.scrollTo({ top: 0 });
        details?.focus({ preventScroll: true });
        await frameSelection();
      }

      return;
    }

    checked = false;
    saving = true;

    try {
      const result = await saveAutomation({
        id: item?.id ?? "",
        revision: item?.revision ?? 0,
        name,
        enabled,
        graphJson: JSON.stringify(canvas.flow),
      });

      saved(result);
    } catch (cause) {
      failure = {
        draft: JSON.stringify([name, enabled, canvas.flow]),
        message:
          cause instanceof HttpError
            ? cause.message
            : "Couldn’t save the workflow. Check your connection and try again.",
      };
    } finally {
      saving = false;
    }
  }
</script>

<div class={["flex min-h-0 flex-1 flex-col", className]}>
  <div class="flex flex-wrap items-center gap-2 border-b border-zinc-950/10 px-3 py-2 dark:border-white/10">
    <IconButton
      label="Back to automations"
      icon="arrow-left"
      disabled={saving}
      onclick={() => {
        destination = undefined;
        if (dirty) discard = true;
        else close();
      }}
    />
    <div
      bind:this={nameBox}
      class="min-w-12 flex-1 rounded-md px-1 focus-within:ring-2 focus-within:ring-action hover:bg-panel"
    >
      <Input
        bare
        aria-label="Workflow name"
        title={name || undefined}
        aria-invalid={nameError || undefined}
        aria-describedby={nameError ? bannerId : undefined}
        placeholder="Name"
        maxlength={100}
        bind:value={name}
        disabled={saving}
        class="truncate font-medium focus:text-clip"
      />
    </div>
    <WorkflowSwitch
      name="enabled"
      label="Enable workflow"
      {enabled}
      disabled={saving}
      onchange={(value) => (enabled = value)}
    />
    <Button
      data-guide={banner || issue
        ? "workflow-error"
        : panel === "preview"
          ? enabled
            ? "workflow-active"
            : "workflow-save"
          : undefined}
      size="sm"
      variant="primary"
      loading={saving}
      onclick={save}>Save</Button
    >
  </div>
  {#if banner}<Alert banner tone="error"><span id={bannerId}>{banner}</span></Alert>{/if}
  <div
    inert={saving}
    class="grid min-h-0 flex-1 grid-rows-[minmax(0,9fr)_minmax(0,11fr)] md:grid-cols-[minmax(0,1fr)_21rem] md:grid-rows-1"
  >
    <div bind:this={workspace} class="workspace relative min-h-0 min-w-0 bg-panel">
      <SvelteFlow
        bind:nodes={canvas.nodes}
        bind:edges={canvas.edges}
        {nodeTypes}
        {edgeTypes}
        oninit={() => void frameSelection()}
        minZoom={0.1}
        maxZoom={2}
        deleteKey={null}
        onbeforeconnect={canvas.wire}
        isValidConnection={({ source, target }) => canLink(canvas.edges, source, target)}
        onnodeclick={({ node, event }) => {
          if (event.target instanceof Element && event.target.closest(".nodrag")) return;
          selectStep(node.id);
        }}
        onselectionchange={({ nodes }) => {
          const selected = nodes[0];
          if (nodes.length === 1 && selected && selected.id !== canvas.selected && panel === "step")
            canvas.selected = selected.id;
        }}
        onedgeclick={({ edge }) => {
          selectStep(edge.source);
        }}
      >
        <Background gap={20} patternColor="var(--dots)" />
      </SvelteFlow>
      <div
        class="absolute bottom-3 left-3 flex flex-col rounded-lg bg-white p-0.5 shadow-sm ring-1 ring-zinc-950/10 md:flex-row dark:bg-zinc-900 dark:shadow-none dark:ring-white/15"
      >
        <IconButton
          icon="git-fork"
          size="sm"
          label="Arrange steps"
          onclick={() => {
            canvas.nodes = arrangeSteps(canvas.nodes, canvas.edges);
            void fit();
          }}
        />
        <IconButton icon="minus" size="sm" label="Zoom out" onclick={() => void controls.zoomOut()} />
        <IconButton icon="plus" size="sm" label="Zoom in" onclick={() => void controls.zoomIn()} />
        <IconButton icon="arrows-pointing-out" size="sm" label="Fit to view" onclick={fit} />
      </div>
    </div>
    <aside
      class="flex min-h-0 min-w-0 flex-col border-t border-zinc-950/10 md:border-t-0 md:border-l dark:border-white/10"
    >
      <div
        data-guide={panel === "step" ? "workflow-tabs" : undefined}
        class="flex items-center gap-2 border-b border-zinc-950/5 px-4 py-3 dark:border-white/10"
      >
        <SegmentedChoice
          label="Automation details"
          options={tabs}
          bind:value={
            () => panel,
            (next) => {
              panel = next;
              if (next === "preview") void fit();
              if (next === "step") void frameSelection();
            }
          }
        />
        {#if panel === "runs" && history}
          <IconButton
            class="ml-auto"
            size="sm"
            icon="arrow-path"
            label="Refresh run history"
            spin={refreshing}
            disabled={refreshing}
            onclick={refresh}
          />
        {/if}
      </div>
      {#key panel + "-" + canvas.selected}
        <div
          bind:this={details}
          tabindex="-1"
          class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 focus:outline-none"
          in:rise
        >
          {#if panel === "runs" && item}
            {#if history}
              <History item={history} problem={loadProblem} />
            {:else}
              <p>This workflow no longer exists. Return to Automations.</p>
            {/if}
          {:else if panel === "preview"}
            <Preview flow={canvas.flow} session={preview} automationId={item?.id} />
          {:else}
            <StepInspector
              problem={issue?.id === canvas.selected ? issue.message : undefined}
              select={(id) => {
                selectStep(id);
                void frameSelection();
              }}
              remove={() => {
                canvas.remove();
                void frameSelection();
              }}
            />
          {/if}
        </div>
      {/key}
    </aside>
  </div>
</div>

<Dialog title="Discard changes?" bind:open={discard}>
  <p>Your unsaved changes will be lost.</p>
  {#snippet footer()}<DialogActions>
      <Button onclick={() => (discard = false)}>Keep editing</Button>
      <Button variant="danger" onclick={leave}>Discard changes</Button>
    </DialogActions>{/snippet}
</Dialog>

<style>
  .workspace {
    --dots: var(--color-zinc-300);
    --xy-edge-stroke: var(--color-zinc-400);
    --xy-edge-stroke-width: 2;
    --xy-background-color: transparent;
    --xy-handle-background-color: var(--color-zinc-500);
  }
  :global(.dark) .workspace {
    --dots: var(--color-zinc-700);
    --xy-edge-stroke: var(--color-zinc-500);
    color-scheme: dark;
  }
  .workspace :global(.svelte-flow__handle) {
    width: 13px;
    height: 13px;
    border-width: 2px;
  }
</style>
