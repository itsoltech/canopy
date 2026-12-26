<script lang="ts">
  import { isTrigger } from "@canopy/domain/automations";
  import { Handle, Position, type NodeProps } from "@xyflow/svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { type CanvasNode } from "./graph.ts";
  import { names, icons, type Port } from "@canopy/domain/automation-editor";
  import { stepSummary } from "./schedule.ts";
  import StepMenu from "./StepMenu.svelte";
  import { getEditor } from "./canvas.svelte.ts";

  const editor = getEditor();
  let { id, data, selected }: NodeProps<CanvasNode> = $props();
  const step = $derived(data.step);
  const ports: Port[] = $derived(step.kind === "condition" ? ["yes", "no"] : ["next"]);
  const outputs = $derived(editor.canvas.edges.filter((edge) => edge.source === id));
  const overview = useOverview();
  const detail = $derived(("threadId" in step && overview.threads.get(step.threadId)?.title) || stepSummary(step));
</script>

<div
  class={[
    "relative w-60 rounded-xl bg-surface text-left shadow-sm ring-zinc-950/15 dark:shadow-none dark:ring-white/20",
    (editor.preview?.has(id) ?? selected) ? "ring-2 ring-action!" : "ring-1",
    editor.preview && !editor.preview?.has(id) && "opacity-55",
  ]}
>
  {#if !isTrigger(step)}<Handle type="target" position={Position.Top} />{/if}
  <div class="flex items-center gap-3 p-3">
    <span
      class={[
        "grid size-9 shrink-0 place-items-center rounded-lg",
        isTrigger(step)
          ? "bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300"
          : step.kind === "condition"
            ? "bg-violet-100 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300"
            : "bg-sky-100 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300",
      ]}
    >
      <Icon name={icons[step.kind]} tone="inherit" />
    </span>
    <div class="min-w-0">
      <div class="text-sm/5 font-medium text-zinc-950 dark:text-white">{names[step.kind]}</div>
      <div
        class={["text-xs/5 text-muted", step.kind === "cron" ? "line-clamp-2 wrap-anywhere tabular-nums" : "truncate"]}
        title={detail}
      >
        {detail}
      </div>
    </div>
  </div>
  {#if step.kind === "condition"}
    <div
      class="grid grid-cols-2 divide-x divide-zinc-950/10 border-t border-zinc-950/10 text-center text-xs/7 font-medium dark:divide-white/10 dark:border-white/10"
    >
      <span class="text-emerald-700 dark:text-emerald-400">Yes</span><span class="text-rose-700 dark:text-rose-400"
        >No</span
      >
    </div>
    <Handle type="source" position={Position.Bottom} id="yes" style="left:25%;background:var(--color-emerald-500)" />
    <Handle type="source" position={Position.Bottom} id="no" style="left:75%;background:var(--color-rose-500)" />
  {:else}
    <Handle type="source" position={Position.Bottom} id="next" />
  {/if}
  {#if editor.editing}
    {#each ports as port (port)}
      {#if !outputs.some((edge) => edge.sourceHandle === port)}
        <div
          class={[
            "absolute top-full flex w-0 flex-col items-center",
            port === "yes" ? "left-1/4" : port === "no" ? "left-3/4" : "left-1/2",
          ]}
        >
          <div class="pointer-events-none h-5 w-px bg-zinc-400 dark:bg-zinc-500"></div>
          <StepMenu compact {id} {port} class="rounded-lg bg-surface ring-1 ring-divider hover:bg-panel" />
        </div>
      {/if}
    {/each}
  {/if}
</div>
