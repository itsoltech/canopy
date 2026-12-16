<script lang="ts">
  import { browser } from "$app/env";
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { create } from "@bufbuild/protobuf";
  import { AgentPreviewInputSchema, AgentTool, type AgentPreviewTarget, type ui } from "@canopy/contracts";
  import { devicePreviewRequest } from "@canopy/domain/agent-tool-settings";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import { browserControl, localId } from "./browser-control.svelte.ts";
  import { PreviewSession } from "./preview-session.svelte.ts";
  import { previewScope, previewScopeKey } from "./preview-client.ts";
  import { isPreviewReady } from "@canopy/domain/release/agent-tools";
  import { openPreviewWindow, previewWindowPath } from "./preview-window.ts";
  import AgentPreviewCanvas from "./AgentPreviewCanvas.svelte";
  import PreviewReport from "./PreviewReport.svelte";
  import PreviewSourceMenu from "./PreviewSourceMenu.svelte";
  import PreviewStatusBar, { type PreviewStatus } from "./PreviewStatusBar.svelte";
  import PreviewToolbar from "./PreviewToolbar.svelte";
  import PreviewUnavailable from "./PreviewUnavailable.svelte";
  import type { PreviewSelection } from "./automatic-preview.svelte.ts";

  let {
    threadId,
    worker,
    active,
    selection,
    onselectionfocus,
    tool = $bindable(AgentTool.BROWSER),
    target = $bindable<AgentPreviewTarget | undefined>(),
    offline = "",
    fit = $bindable<"fit" | "actual">("fit"),
    location = "sidebar",
    onmove,
    projectId,
    sharedDevice = false,
    reportWindow,
  }: {
    threadId: string;
    worker?: ui.Worker;
    active: boolean;
    selection?: PreviewSelection;
    onselectionfocus?: () => void;
    tool?: AgentTool;
    target?: AgentPreviewTarget;
    offline?: string;
    fit?: "fit" | "actual";
    location?: "sidebar" | "tab" | "window";
    onmove?: (target?: AgentPreviewTarget) => void;
    /** Enables filling the project's logins in Browser Preview. */
    projectId?: string | undefined;
    sharedDevice?: boolean;
    reportWindow?: string;
  } = $props();

  const session = new PreviewSession();
  let display = $state<AgentPreviewCanvas>();
  let report = $state<PreviewReport>();
  const paused = $derived(report?.paused() ?? false);
  let stopWatch: (() => void) | undefined;
  let watchingKey = "";
  let foreground = $state(false);
  let visible = $state(false);
  let connected = $state<boolean>();
  let root = $state<HTMLDivElement>();
  let retry = $state(0);
  let expanded = $state(false);
  const canOpenWindow = browser && (!window.canopyDesktop || Boolean(window.canopyDesktop.openPreviewWindow));
  let openingWindow = $state(false);
  let windowError = $state("");
  let focusAddress = $state<(() => void) | undefined>();
  let focusedSelection: PreviewSelection | undefined;
  const item = $derived(worker?.agentTools.find((entry) => entry.tool?.tool === tool));

  const unavailable = $derived(
    offline ||
      (connected === false
        ? "You’re offline. Reconnect to open this preview."
        : !worker?.online
          ? "Reconnect this computer to open a live preview."
          : target?.deviceWorkerId && (worker.nodeId || !item?.remoteDeviceSupported)
            ? "Update Canopy on the thread’s home computer and worker, then reopen Preview."
            : ""),
  );

  const remote = $derived(tool === AgentTool.DEVICE && sharedDevice && !worker?.nodeId);

  const allowed = $derived(
    !unavailable && (remote || Boolean(item?.enabled && isPreviewReady(item.tool) && !item.blockedReason)),
  );

  const held = $derived(tool === AgentTool.BROWSER && browserControl.paused(threadId));
  const live = $derived(["ready", "frame"].includes(session.state));
  const failed = $derived(["error", "closed"].includes(session.state));
  const interactive = $derived(live && Boolean(session.frame));
  let focused = $state(false);

  const status = $derived.by((): PreviewStatus => {
    if (held) return { label: "Preview paused", tone: "neutral" };

    if (live && !session.frame) return { label: "Waiting", tone: "neutral" };

    if (live) return { label: session.mode === "screenshots" ? "Screenshots" : "Live", tone: "emerald" };

    if (session.state === "reconnecting") return { label: "Reconnecting…", tone: "neutral" };

    if (failed) return { label: "Disconnected", tone: "rose" };

    return { label: allowed ? "Connecting…" : "Not ready", tone: "neutral" };
  });

  function watchKey(value?: AgentPreviewTarget): string {
    return JSON.stringify([
      previewScopeKey(threadId, worker?.id ?? "", tool, value),
      devicePreviewRequest(tool, remote, value).remoteDevice ?? false,
      retry,
    ]);
  }

  const requested = $derived(watchKey(target));
  const bound = $derived(session.targets.find((entry) => entry.id === session.targetId && entry.deviceLeaseId));

  // A manual watch can join a reservation that the agent acquired while the catalog was open.
  // Keep that identity on retry, resume, and handoff, including after a grant disappears.
  $effect(() => {
    if (live && tool === AgentTool.DEVICE && !target?.deviceLeaseId && bound && watchingKey === requested) {
      watchingKey = watchKey(bound);
      target = bound;
    }
  });

  $effect(() => {
    const requested = selection;
    const element = root;

    if (!requested || !active || !element || requested === focusedSelection) return;
    focusedSelection = requested;
    void tick().then(() => {
      if (element.isConnected && untrack(() => active)) {
        element.querySelector("button")?.focus({ preventScroll: true });
        onselectionfocus?.();
      }
    });
  });

  onMount(() => {
    const sync = () => {
      foreground = document.visibilityState === "visible";
      connected = navigator.onLine;
    };

    const observer = new IntersectionObserver((entries) => (visible = Boolean(entries.at(-1)?.isIntersecting)));
    const fullscreenChanged = () => (expanded = document.fullscreenElement === root);

    if (root) observer.observe(root);
    document.addEventListener("visibilitychange", sync);
    document.addEventListener("fullscreenchange", fullscreenChanged);
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    sync();

    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
      document.removeEventListener("fullscreenchange", fullscreenChanged);
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  });

  onDestroy(() => stopWatch?.());

  $effect(() => {
    const key = requested;

    if (!active || !foreground || !visible || !allowed || held) {
      untrack(() => stopWatch?.());
      stopWatch = undefined;
      watchingKey = "";

      return;
    }

    if (watchingKey === key) return;
    watchingKey = key;
    untrack(() => {
      stopWatch = session.connect(threadId, previewScope(tool, target), devicePreviewRequest(tool, remote, target));
    });
  });

  function chooseTool(value: AgentTool): void {
    tool = value;
    target = undefined;
  }

  function chooseTarget(value: AgentPreviewTarget): void {
    if (tool === AgentTool.BROWSER) {
      session.input(create(AgentPreviewInputSchema, { kind: "tab", text: value.id }));
    } else target = value;
  }

  async function move(): Promise<void> {
    const selected = session.targets.find((entry) => entry.id === session.targetId) ?? target;

    if (document.fullscreenElement === root) await document.exitFullscreen();
    expanded = false;
    onmove?.(selected);
  }

  async function openWindow(): Promise<void> {
    if (openingWindow) return;
    openingWindow = true;
    windowError = "";
    const selected = session.targets.find((entry) => entry.id === session.targetId) ?? target;

    try {
      if (!(await openPreviewWindow(previewWindowPath(threadId, worker?.id ?? "", tool, fit, selected))))
        windowError = "The browser blocked the preview window. Allow pop-ups for Canopy and try again.";
    } catch {
      windowError = "Could not open the preview window. Try again.";
    } finally {
      openingWindow = false;
    }
  }

  async function toggleExpanded(): Promise<void> {
    if (!root) return;

    if (location === "window") expanded = !expanded;
    else if (document.fullscreenElement === root) await document.exitFullscreen();
    else if (expanded) expanded = false;
    else {
      try {
        await root.requestFullscreen();
      } catch {
        expanded = true;
      }
    }
  }
</script>

<div
  bind:this={root}
  class={[
    "density-chrome @container flex h-full min-h-0 min-w-0 flex-col bg-surface text-ink",
    expanded && "fixed inset-0 z-50 h-dvh w-screen",
  ]}
>
  <div class="flex min-h-10 shrink-0 flex-wrap items-center gap-x-1 gap-y-1.5 border-b border-divider px-2 py-1.5">
    <PreviewSourceMenu {tool} onchange={chooseTool} />
    {#if allowed && !held}
      <PreviewToolbar
        {tool}
        url={session.url}
        targets={session.targets}
        targetId={session.targetId || target?.id || ""}
        enabled={tool === AgentTool.DEVICE ? interactive : live}
        oninput={(input) => session.input(input)}
        onselect={chooseTarget}
        {projectId}
        bind:focusAddress
        class={[
          "order-last flex-1 basis-full",
          tool === AgentTool.BROWSER ? "@2xl:order-none @2xl:basis-0" : "@md:order-none @md:basis-0",
        ]}
      />
    {/if}
    <div class="ml-auto flex shrink-0 items-center gap-0.5">
      {#if tool === AgentTool.BROWSER && allowed && localId(threadId) && !worker?.nodeId}
        <Button
          size="sm"
          onclick={() => browserControl.start({ threadId, handoffId: "manual", workerName: worker?.name })}
          >{held ? "Reopen browser" : "Take control"}</Button
        >
      {/if}
      {#if !held}
        <PreviewReport
          bind:this={report}
          {display}
          {session}
          {threadId}
          workerId={worker?.id ?? ""}
          {reportWindow}
          {tool}
          active={active && allowed && visible && foreground && interactive}
          onadded={() => {
            if (location === "window") session.setNotice("Report added to the thread’s draft");
            else {
              if (document.fullscreenElement === root) void document.exitFullscreen().catch(() => {});
              expanded = false;
            }
          }}
        />
      {/if}
      <IconButton
        size="sm"
        icon={fit === "fit" ? "arrows-pointing-out" : "arrows-pointing-in"}
        label={fit === "fit" ? "Show actual size" : location === "window" ? "Fit to window" : "Fit to panel"}
        disabled={!live}
        onclick={() => (fit = fit === "fit" ? "actual" : "fit")}
      />
      {#if onmove}
        <DropdownMenu label="Preview placement" placement="bottom-end">
          {#snippet trigger(props)}
            <IconButton size="sm" icon="ellipsis-horizontal" label="More preview actions" {...props} />
          {/snippet}
          <MenuItem
            icon={location === "sidebar" ? "square-2-stack" : "view-columns"}
            onselect={() => void move().catch(() => {})}
            >{location === "sidebar" ? "Open in tab" : "Open in sidebar"}</MenuItem
          >
          {#if canOpenWindow}
            <MenuItem icon="window" disabled={openingWindow} onselect={() => void openWindow()}
              >Open in new window</MenuItem
            >
          {/if}
        </DropdownMenu>
      {/if}
      <IconButton
        size="sm"
        icon={expanded ? "arrows-pointing-in" : "arrow-top-right-on-square"}
        label={expanded ? (location === "window" ? "Restore preview" : "Exit fullscreen") : "Expand preview"}
        onclick={() => void toggleExpanded().catch(() => {})}
      />
    </div>
  </div>
  {#if windowError}
    <p class="border-b border-divider px-3 py-2 text-xs text-rose-700 dark:text-rose-400" role="alert">{windowError}</p>
  {/if}
  {#if allowed}
    {#if held}
      <p class="m-auto max-w-sm px-5 text-center text-sm/5 text-muted">
        Reopen the browser here to return control. To answer a request, use its original card instead.
      </p>
    {:else if failed}
      <div class="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <p class="text-sm/5 font-medium">Preview unavailable</p>
        <p class="max-w-72 text-sm/5 text-muted">Check the connection and tool status, then retry.</p>
        {#if target?.deviceLeaseId}
          <Button
            size="sm"
            onclick={() => {
              target = undefined;
              retry++;
            }}>Choose a device</Button
          >
        {:else}<Button size="sm" icon="arrow-path" onclick={() => retry++}>Retry preview</Button>{/if}
        {#if session.detail}<div class="max-w-72 text-sm/5 text-muted">
            <Disclosure>
              {#snippet summary()}Show details{/snippet}
              <p class="pt-2 break-words">{session.detail}</p>
            </Disclosure>
          </div>{/if}
      </div>
    {:else}
      {#key session.previewId}
        <AgentPreviewCanvas
          bind:this={display}
          event={session.frame}
          {paused}
          previewId={session.previewId}
          enabled={interactive && !paused}
          emptyText={session.detail || "Waiting for the first live frame…"}
          notice={session.frame ? session.notice : ""}
          bind:fit
          bind:focused
          browser={tool === AgentTool.BROWSER}
          onaddress={tool === AgentTool.BROWSER ? focusAddress : undefined}
          oninput={(input) => session.input(input)}
          onpaint={(frame) => session.painted(frame)}
          onframeerror={(frame) => session.frameError(frame)}
        />
      {/key}
    {/if}
  {:else}
    <PreviewUnavailable {worker} {tool} {item} offline={unavailable} standalone={location === "window"} />
  {/if}
  <PreviewStatusBar
    status={unavailable ? undefined : status}
    context={bound || target?.deviceWorkerId
      ? session.title || target?.label || "Shared device"
      : `${worker?.name || "Computer"} · ${session.title || target?.label || "This thread"}`}
    focused={focused && interactive}
    {interactive}
    browser={tool === AgentTool.BROWSER}
    viewport={allowed && !failed && tool === AgentTool.BROWSER && session.frame
      ? {
          width: session.frame.viewportWidth || session.frame.width,
          height: session.frame.viewportHeight || session.frame.height,
          enabled: interactive,
        }
      : undefined}
    size={session.frame}
    onresize={(width, height) => {
      if (interactive) session.input(create(AgentPreviewInputSchema, { kind: "resize", width, height }));
    }}
  />
</div>
