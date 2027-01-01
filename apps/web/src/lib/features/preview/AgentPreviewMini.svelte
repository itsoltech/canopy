<script lang="ts">
  import FloatConversation from "#lib/features/desktop/FloatConversation.svelte";
  import { onMount, tick, untrack, type Snippet } from "svelte";
  import { AgentTool, type AgentPreviewTarget, type ui } from "@canopy/contracts";
  import type { DirectBotPreview } from "#lib/features/bots/bot-previews.svelte.ts";
  import { devicePreviewRequest } from "@canopy/domain/agent-tool-settings";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import { previewScope, previewScopeKey } from "./preview-client.ts";
  import PreviewFrame from "./PreviewFrame.svelte";
  import { isPreviewReady } from "@canopy/domain/release/agent-tools";
  import { browserControl } from "./browser-control.svelte.ts";
  import { PreviewSession } from "./preview-session.svelte.ts";

  /**
   * Passive watch in the thread or in bot chat. The parent owns activity, placement and sidebar handoff;
   * `active` must be false while the sidebar preview is open. `onminimize` toggles both minimize and restore.
   * Page visibility, intersection, online state and access gate the stream. Effect cleanup aborts the watch
   * and discards its frame on every scope change or unmount; object URLs and observers are disposed separately.
   */
  let {
    threadId,
    direct,
    worker,
    tool,
    target,
    activityId,
    settled,
    active,
    minimized,
    onminimize,
    onexpand,
    moveHandle,
    next,
    offline = "",
  }: {
    threadId: string;
    direct?: DirectBotPreview;
    worker?: ui.Worker;
    tool: AgentTool;
    target?: AgentPreviewTarget;
    activityId: string;
    settled: boolean;
    active: boolean;
    minimized: boolean;
    onminimize: () => void;
    onexpand?: (target?: AgentPreviewTarget) => void;
    moveHandle?: Snippet | undefined;
    next?: Snippet | undefined;
    offline?: string;
  } = $props();

  const session = new PreviewSession(undefined, () => untrack(() => enlarged));
  let root = $state<HTMLElement>();
  let foreground = $state(false);
  let visible = $state<boolean>();
  let connected = $state<boolean>();
  let enlarged = $state(false);
  let actualSize = $state(false);
  let retry = $state(0);
  let stopWatch: (() => void) | undefined;
  let watchedScope = $state("");
  const name = $derived(tool === AgentTool.BROWSER ? "Browser" : tool === AgentTool.DEVICE ? "Device" : "Desktop");

  const icon = $derived(
    tool === AgentTool.BROWSER ? "globe-alt" : tool === AgentTool.DEVICE ? "square" : "computer-desktop",
  );

  const followAgent = $derived(!direct && tool === AgentTool.DESKTOP);
  const workerId = $derived(worker?.id ?? "");
  const computer = $derived(direct?.turn.desktopComputer ?? worker?.name ?? "");

  const scopeKey = $derived(
    direct
      ? JSON.stringify([
          direct.botId,
          direct.turn.turnId,
          direct.turn.desktopWorkerId,
          direct.tool,
          direct.turn.desktopApp,
        ])
      : previewScopeKey(threadId, workerId, tool, target, followAgent),
  );

  const item = $derived(worker?.agentTools.find((entry) => entry.tool?.tool === tool));

  const leased = $derived(
    Boolean(tool === AgentTool.DEVICE && target?.deviceLeaseId && target.deviceWorkerId && !worker?.nodeId),
  );

  const ready = $derived(leased ? Boolean(item?.remoteDeviceSupported) : isPreviewReady(item?.tool));
  const installing = $derived(!leased && item?.tool?.install?.state === "running");
  const unavailable = $derived(Boolean(offline || !connected || (!direct && !worker?.online)));

  const allowed = $derived(
    !unavailable &&
      (direct
        ? Boolean(direct.turn.desktopApp.trim())
        : ready && Boolean(leased || (item?.enabled && !item.blockedReason))),
  );

  const browserPaused = $derived(!direct && tool === AgentTool.BROWSER && browserControl.paused(threadId));

  const watching = $derived(active && !minimized && foreground && (visible || enlarged) && allowed && !browserPaused);

  const failed = $derived(["error", "closed", "unconfirmed"].includes(session.state));
  const currentSession = $derived(watchedScope === scopeKey ? session : undefined);
  const frame = $derived(watching ? currentSession?.frame : undefined);
  const lastImage = $derived(settled && frame?.agentObservation);

  const caption = $derived.by(() => {
    if (direct) return tool === AgentTool.BROWSER ? "" : direct.turn.desktopApp;

    if (followAgent) return frame?.title ?? "";

    return (leased && currentSession?.title) || target?.label || frame?.title || currentSession?.title || "";
  });

  const source = $derived(followAgent ? frame : currentSession);
  const selected = $derived(source?.targets.find((entry) => entry.id === source.targetId));
  const canExpand = $derived(!followAgent || !frame || Boolean(frame.targetId && selected));

  const status = $derived.by(() => {
    if (browserPaused) return { title: "Preview paused", detail: "Open Browser Preview to return control." };

    if (offline || (!direct && !worker?.online))
      return { title: "Computer offline", detail: "Reconnect this computer to resume." };

    if (connected === undefined) return { title: "Connecting…", detail: "" };

    if (!connected) return { title: "You’re offline", detail: "Reconnect to resume this preview." };

    if (installing) return { title: "Installing tool…", detail: "" };

    if (!direct && !ready) return { title: "Tool not ready", detail: "Open Preview to check this tool." };

    if (!leased && item?.blockedReason)
      return { title: "Preview unavailable", detail: "Open Preview to check access and tool status." };

    if (!direct && !leased && !item?.enabled)
      return { title: "Access needed", detail: "Open Preview to allow agent access." };

    if (!active || !foreground || (!enlarged && visible === false)) return { title: "Preview paused", detail: "" };

    if ((!visible && !enlarged) || !currentSession) return { title: "Connecting…", detail: "" };

    if (session.state === "reconnecting") return { title: "Reconnecting…", detail: "" };

    if (session.state === "unconfirmed") return { title: "Agent view unavailable", detail: session.detail };

    if (failed) return { title: "Preview disconnected", detail: "Check the connection, then retry." };

    if (session.state === "ready" && !frame) {
      if (followAgent) return { title: "Waiting for the agent’s view…", detail: "" };

      if (!direct && tool === AgentTool.DEVICE && !session.targetId)
        return { title: "Choose a target", detail: "Open Preview to choose a device." };
    }

    return {
      title: session.state === "connecting" ? "Connecting…" : "Waiting for image…",
      detail: "",
    };
  });

  onMount(() => {
    const sync = () => {
      foreground = document.visibilityState === "visible";
      connected = navigator.onLine;
    };

    const observer = new IntersectionObserver((entries) => (visible = Boolean(entries.at(-1)?.isIntersecting)));

    if (root) observer.observe(root);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    sync();

    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  });

  $effect(() => {
    const key = scopeKey;
    void retry;

    if (!watching) return;
    watchedScope = key;

    const stop = untrack(() =>
      direct
        ? session.connectBot(direct.botId, direct.turn.turnId, direct.tool)
        : session.connect(threadId, previewScope(tool, target), {
            maxFps: onexpand ? 15 : 0,
            followAgent,
            ...devicePreviewRequest(tool, false, target),
          }),
    );

    stopWatch = stop;

    return () => {
      stop();

      if (stopWatch === stop) stopWatch = undefined;
    };
  });

  $effect.pre(() => {
    const id = activityId;
    const paused = settled;
    untrack(() => session.images.activity(id, paused));
  });

  function handoff(action: () => void): void {
    stopWatch?.();
    stopWatch = undefined;
    action();
  }

  function expand(): void {
    if (!onexpand) {
      actualSize = false;
      enlarged = true;

      return;
    }

    if (!canExpand) return;
    const destination = selected ?? target;
    handoff(() => onexpand(destination));
  }

  async function toggle(): Promise<void> {
    const focused = root?.querySelector("[data-preview-toggle]") === document.activeElement;
    handoff(onminimize);
    await tick();

    if (focused) root?.querySelector<HTMLButtonElement>("[data-preview-toggle]")?.focus({ preventScroll: true });
  }
</script>

<section
  bind:this={root}
  aria-label={`${name} preview`}
  class={[
    "density-chrome pointer-events-auto flex max-w-full flex-col overflow-hidden rounded-xl bg-surface text-ink shadow-sm ring-1 ring-divider dark:shadow-none",
    moveHandle ? "max-h-(--pip-height) w-full touch-none" : "max-h-[45dvh] w-80",
  ]}
>
  <div
    class={[
      "flex h-10 shrink-0 items-center border-b border-divider sm:h-9",
      moveHandle ? "gap-1 pr-2 pl-1" : "gap-2 pr-1.5 pl-3",
    ]}
    class:border-transparent={minimized}
  >
    {#if moveHandle}{@render moveHandle()}{:else}<Icon name={icon} />{/if}
    <span class={["text-sm/5 font-medium", moveHandle ? "truncate" : "shrink-0"]}>{name}</span>
    {#if !next}
      <div class="flex min-w-0 flex-1 gap-1 overflow-hidden text-sm/5 text-muted sm:text-xs/5">
        {#if !minimized}
          {#if lastImage && !moveHandle}<span class="shrink-0">Last view{caption ? " ·" : ""}</span>{/if}
          <TruncatedText text={caption || (!onexpand ? computer : "")} />
        {/if}
      </div>
    {/if}
    <div class={["ml-auto flex shrink-0 items-center", !next && "gap-1"]}>
      {@render next?.()}
      {#if tool === AgentTool.DESKTOP}<FloatConversation />{/if}
      <IconButton
        size="sm"
        icon="chevron-down"
        iconClass={minimized ? "rotate-180" : undefined}
        label={minimized ? "Restore preview" : "Minimize preview"}
        aria-expanded={!minimized}
        data-preview-toggle
        onclick={() => void toggle()}
      />
      <IconButton
        size="sm"
        icon={onexpand ? "arrow-top-right-on-square" : "arrows-pointing-out"}
        label={onexpand ? "Open in sidebar" : "Enlarge preview"}
        disabled={onexpand ? !canExpand : minimized}
        onclick={expand}
      />
    </div>
  </div>
  <!-- Keep the image binding live across restore, even when the compact header omits the caption.
       The watch still stops and drops its frame while minimized. -->
  <div
    hidden={minimized}
    class={[
      "[container-type:size] relative aspect-2/1 min-h-0 place-items-center overflow-hidden bg-panel",
      !minimized && "grid",
      !moveHandle && "max-h-40",
    ]}
  >
    {#if !enlarged}{@render image(false)}{/if}
    {#if moveHandle && lastImage}
      <span class="absolute right-1.5 bottom-1.5 rounded bg-surface px-1.5 py-0.5 text-xs">Last view</span>
    {/if}
  </div>
</section>

{#if !onexpand}
  <Dialog bind:open={enlarged} title={`${name} preview`} size="wide">
    <div class="mb-2 flex min-w-0 items-center gap-2 text-sm text-muted">
      <TruncatedText text={computer} class={caption && "max-w-1/3 shrink-0"} />
      {#if lastImage}<span class="shrink-0">Last view</span>{/if}
      {#if caption}<TruncatedText text={caption} />{/if}
      <div class="ml-auto shrink-0">
        <IconButton
          size="sm"
          icon={actualSize ? "arrows-pointing-in" : "arrows-pointing-out"}
          label={actualSize ? "Fit to window" : "Show actual size"}
          disabled={!frame}
          onclick={() => (actualSize = !actualSize)}
        />
      </div>
    </div>
    <div
      class="[container-type:size] relative flex h-[min(66dvh,100vw)] overflow-auto overscroll-contain rounded-lg bg-panel"
    >
      {#if enlarged}{@render image(true)}{/if}
    </div>
  </Dialog>
{/if}

{#snippet image(large: boolean)}
  {#if frame}
    <div
      class={["relative", large && "m-auto shrink-0"]}
      style:width={large && actualSize ? `${frame.width}px` : `min(100cqw, ${(100 * frame.width) / frame.height}cqh)`}
      style:aspect-ratio={`${frame.width} / ${frame.height}`}
    >
      {#key frame.agentObservation && !frame.targetId ? frame : frame.targetId}
        <PreviewFrame
          {frame}
          cursorScale={large ? 0.6 : 0.4}
          aria-label={lastImage
            ? `Last ${name} view`
            : frame.agentObservation
              ? "Agent screenshot"
              : `Live ${name} preview`}
          class="block size-full"
          onpaint={(painted) => session.painted(painted)}
          onframeerror={(failedFrame) => session.frameError(failedFrame)}
        />
      {/key}
    </div>
  {:else}
    <div class="absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-5 text-center" role="status">
      {#if watching && !failed && !status.detail}<Spinner class="mb-1 text-muted" />{/if}
      <p class="text-sm/5 font-medium">{status.title}</p>
      {#if status.detail}<p class="max-w-60 text-sm/5 text-muted sm:text-xs/5">{status.detail}</p>{/if}
      {#if watching && failed}<div class="mt-1">
          <Button size="sm" icon="arrow-path" onclick={() => retry++}>Retry preview</Button>
        </div>{/if}
    </div>
  {/if}
{/snippet}
