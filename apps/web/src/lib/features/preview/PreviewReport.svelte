<script lang="ts">
  import { onDestroy } from "svelte";
  import { AgentTool } from "@canopy/contracts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import type AgentPreviewCanvas from "./AgentPreviewCanvas.svelte";
  import type { PreviewSession } from "./preview-session.svelte.ts";
  import { useReportDraft } from "./report-draft.ts";
  import { exportReport, freezeFrame, type ReportMark, type ReportTool } from "./report-image.ts";
  import { sendWindowReport, type ReportDestination } from "./report-window.ts";
  import ReportCanvas from "./ReportCanvas.svelte";

  let {
    display,
    session,
    threadId,
    workerId,
    reportWindow,
    tool,
    active,
    onadded,
  }: {
    display?: AgentPreviewCanvas | undefined;
    session: PreviewSession;
    threadId: string;
    workerId: string;
    reportWindow?: string | undefined;
    tool: AgentTool;
    active: boolean;
    onadded: () => void;
  } = $props();

  const gateway = useGatewayCapabilities();
  const draft = useReportDraft();
  const scope = $derived(gateway?.clientPreferencesScope);

  let snapshot = $state.raw<{
    source: HTMLCanvasElement;
    image: string;
    viewport: string;
    destination: ReportDestination;
    previewId: string;
    targetId: string;
    controller: AbortController;
    id: string;
    releasePanel: (() => void) | undefined;
  }>();

  let open = $state(false);
  let mode = $state<ReportTool>("highlight");
  let marks = $state.raw<ReportMark[]>([]);
  let drawing = $state(false);
  let note = $state("");
  let saving = $state(false);
  let error = $state("");
  let failed = $state(false);
  const highlighted = $derived(marks.some((mark) => mark.tool === "highlight"));

  export function paused() {
    return Boolean(snapshot);
  }

  function capture() {
    const frame = display?.visibleFrame();

    if (!active || !frame || !scope || snapshot) return;

    try {
      const source = freezeFrame(frame.canvas);
      const name = tool === AgentTool.BROWSER ? "Browser" : tool === AgentTool.DESKTOP ? "Desktop" : "Device";

      const viewport =
        frame.viewportWidth && frame.viewportHeight ? `viewport ${frame.viewportWidth} × ${frame.viewportHeight}` : "";

      snapshot = {
        source,
        image: `${name} screenshot ${source.width} × ${source.height} px`,
        viewport,
        destination: { scope, threadId, workerId },
        previewId: session.previewId,
        targetId: frame.targetId,
        controller: new AbortController(),
        id: crypto.randomUUID(),
        releasePanel: draft?.holdPanel(),
      };
      open = true;
    } catch {
      session.setNotice("Could not capture the screenshot. Wait for another frame and try again.");
    }
  }

  function release() {
    snapshot?.controller.abort();
    snapshot?.releasePanel?.();
  }

  function clear() {
    release();
    snapshot = undefined;
    mode = "highlight";
    marks = [];
    drawing = saving = open = failed = false;
    note = error = "";
  }

  onDestroy(release);

  const valid = $derived(
    active &&
      snapshot &&
      snapshot.previewId === session.previewId &&
      snapshot.targetId === session.frame?.targetId &&
      snapshot.destination.scope === scope &&
      snapshot.destination.threadId === threadId &&
      snapshot.destination.workerId === workerId,
  );

  $effect.pre(() => {
    if (snapshot && !valid) clear();
  });

  async function add() {
    const current = snapshot;

    if (!current || !valid || saving || drawing || failed || !highlighted) return;
    saving = true;
    error = "";

    try {
      const file = await exportReport(current.source, marks);

      if (current !== snapshot || !valid || !open || current.controller.signal.aborted) return;
      const summary = [current.image, current.viewport].filter(Boolean).join(", ");
      const text = note.trim() ? `${summary}\n${note.trim()}` : summary;
      const report = { id: current.id, file, text };

      const problem =
        reportWindow !== undefined
          ? await sendWindowReport(reportWindow, current.destination, report, current.controller.signal)
          : draft
            ? draft.add(current.destination, report)
            : "No draft is available. Reopen Preview from this thread.";

      if (current !== snapshot) return;

      if (problem) error = problem;
      else {
        open = false;
        onadded();
      }
    } catch {
      if (current === snapshot) error = "Could not add the screenshot. Check the draft and try again.";
    } finally {
      if (current === snapshot) saving = false;
    }
  }
</script>

<IconButton
  size="sm"
  icon="pencil-square"
  label="Report a bug"
  disabled={!active || !scope || (!snapshot && !display?.visibleFrame())}
  onclick={capture}
/>
{#if snapshot}
  <Dialog
    bind:open
    title="Report a bug"
    size="wide"
    bare
    fullscreen
    dismissible={!saving}
    onexited={clear}
    class="sm:max-w-[76rem]"
  >
    <div
      class="report-editor flex h-(--window-safe-height) min-h-fit flex-col pt-5 sm:h-[min(90dvh,var(--window-safe-height))] sm:pt-0"
    >
      <div class="col-span-full flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
        <div class="grid gap-0.5">
          <p aria-hidden="true" class="text-lg font-semibold">Report a bug</p>
          <p class="flex flex-wrap gap-x-1 text-sm text-muted tabular-nums sm:text-xs">
            <span>{snapshot.image}{snapshot.viewport ? "," : ""}</span>
            {#if snapshot.viewport}<span>{snapshot.viewport}</span>{/if}
          </p>
        </div>
        <div class="flex items-center gap-3">
          <SegmentedChoice
            label="Drawing tool"
            bind:value={mode}
            options={[
              { value: "highlight", label: "Highlight" },
              { value: "redact", label: "Redact" },
            ]}
            disabled={saving || drawing || failed}
            class="pointer-coarse:[&>button]:min-h-11"
          />
          <IconButton
            icon="arrow-uturn-left"
            label="Undo last mark"
            disabled={saving || drawing || !marks.length}
            onclick={() => (marks = marks.slice(0, -1))}
          />
        </div>
      </div>
      <div class="group flex min-h-40 flex-1 flex-col gap-3 border-y border-divider bg-panel p-3 sm:p-4">
        <ReportCanvas
          source={snapshot.source}
          bind:marks
          bind:drawing
          tool={mode}
          disabled={saving || failed}
          class="min-h-0 flex-1"
          onerror={() => {
            failed = true;
            error = "Could not show the screenshot. Cancel and capture it again.";
          }}
        />
        <p class="text-center text-sm text-pretty text-muted" role="status">
          <span class="group-has-[canvas:focus-visible]:hidden">
            {mode === "highlight"
              ? "Drag around the problem."
              : !highlighted && marks.length
                ? "Select Highlight to continue."
                : "Drag to hide details permanently."}
          </span>
          <span class="hidden group-has-[canvas:focus-visible]:inline" aria-hidden="true">
            Move with arrows. Press Enter at each corner.
          </span>
        </p>
      </div>
      <div
        class="flex flex-col justify-between gap-3 px-4 pt-3 pb-[max(--spacing(4),env(safe-area-inset-bottom))] sm:px-5"
      >
        <Field label="What went wrong?" optional>
          <Textarea name="note" bind:value={note} rows={2} resize={false} maxlength={1000} disabled={saving} />
        </Field>
        {#if error}<Alert tone="error">{error}</Alert>{/if}
        <div class="flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" disabled={saving} onclick={() => (open = false)}>Cancel</Button>
          <Button variant="primary" loading={saving} disabled={drawing || failed || !highlighted} onclick={add}
            >Add to draft</Button
          >
        </div>
      </div>
    </div>
  </Dialog>
{/if}

<style>
  @media (width >= 40rem) and (height <= 36rem) {
    .report-editor {
      display: grid;
      grid-template-columns: minmax(0, 1fr) min(44%, 20rem);
      grid-template-rows: auto 1fr;
    }
  }
</style>
