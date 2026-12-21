<script lang="ts">
  import { BROWSER_MASKS_LOST, CLOSE_TAB_FAILED } from "@canopy/domain/agent-tool-settings";
  import { AgentTool } from "@canopy/contracts";
  import { onDestroy, untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import BrowserTabs from "./BrowserTabs.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import AgentPreviewCanvas from "./AgentPreviewCanvas.svelte";
  import { browserSite, browserControl } from "./browser-control.svelte.ts";
  import { previewScope } from "./preview-client.ts";
  import { PreviewSession } from "./preview-session.svelte.ts";

  let { request, class: className }: { request: NonNullable<typeof browserControl.current>; class?: ClassValue } =
    $props();

  const { threadId, handoffId, workerName } = untrack(() => request);
  let open = $state(true);

  onDestroy(() => {
    if (browserControl.current === request) browserControl.current = undefined;
  });

  const session = new PreviewSession(() => browserControl.acquired.add(threadId));
  let retry = $state(0);
  let confirming = $state(false);
  let fit = $state<"fit" | "actual">("fit");
  const site = $derived(browserSite(session.url));
  const enabled = $derived(session.controlled && !!session.frame && !session.returning);

  // Each attempt is a new watch. Closing discards the frame and input without returning control.
  $effect(() => {
    void retry;

    if (!open) return;

    return untrack(() => session.connect(threadId, previewScope(AgentTool.BROWSER), { browserHandoffId: handoffId }));
  });

  $effect(() => {
    if (open && session.state === "returned") {
      confirming = false;
      open = false;
      untrack(() => browserControl.returned(request));
    } else if (!open || !session.controlled || session.returnBlocked) confirming = false;
  });
</script>

<svelte:window onpagehide={() => (open = false)} />

<Dialog
  bind:open
  title="Browser control"
  bare
  fullscreen
  size="wide"
  onexited={() => {
    if (browserControl.current === request) browserControl.current = undefined;
  }}
  dismissible={!session.returning}
  class={className}
>
  <div
    class="flex h-[min(90dvh,var(--window-safe-height))] min-w-0 flex-col text-base/6 max-sm:h-(--window-safe-height) sm:text-sm/6"
  >
    <div class="flex min-w-0 items-center gap-2 border-b border-divider px-4 py-2 max-sm:pt-5">
      <div class="min-w-0 flex-1">
        <p class="font-semibold" role="status">{session.controlled ? "You have control" : "Browser control"}</p>
        {#if session.controlled}
          <p dir="ltr" class="max-h-20 overflow-auto text-sm/5 wrap-anywhere select-text">{site}</p>
        {/if}
      </div>
      {#if session.controlled}
        <BrowserTabs
          targets={session.targets}
          targetId={session.targetId}
          enabled={!session.returning}
          oninput={(input) => session.input(input)}
        />
        <IconButton
          icon={fit === "fit" ? "arrows-pointing-out" : "arrows-pointing-in"}
          label={fit === "fit" ? "Show actual size" : "Fit to window"}
          disabled={!enabled}
          onclick={() => (fit = fit === "fit" ? "actual" : "fit")}
        />
      {/if}
      <IconButton icon="x-mark" label="Close preview" disabled={session.returning} onclick={() => (open = false)} />
    </div>
    {#if session.state === "error"}
      <div class="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 overflow-auto p-5 text-center">
        <p role="alert" class="max-w-md text-pretty">{session.detail}</p>
        <Button onclick={() => retry++}>Retry</Button>
      </div>
    {:else if session.controlled}
      {#key session.previewId}
        <AgentPreviewCanvas
          event={session.frame}
          notice={session.notice === CLOSE_TAB_FAILED ? CLOSE_TAB_FAILED : ""}
          previewId={session.previewId}
          {enabled}
          browser
          bind:fit
          oninput={(input) => session.input(input)}
          onpaint={(frame) => session.painted(frame)}
          onframeerror={(frame) => session.frameError(frame)}
        />
      {/key}
    {:else if open}
      <p role="status" class="m-auto flex items-center gap-2 p-4 text-muted"><Spinner />Waiting for browser control…</p>
    {/if}
    <div
      class="grid max-h-[45%] min-w-0 gap-3 overflow-y-auto border-t border-divider px-4 py-3 pb-[max(--spacing(3),env(safe-area-inset-bottom))]"
    >
      <p class="text-sm/5 text-pretty wrap-anywhere text-muted">
        {#if workerName}Continue only if you trust the worker “<bdi>{workerName}</bdi>”.{:else}Use only a trusted
          worker.{/if}
        Only Canopy’s Browser tools pause. The agent may still have shell access.
        {#if session.controlled}Closing this preview keeps those tools paused.{/if}
      </p>
      {#if session.controlled}
        <div class="flex flex-wrap items-center justify-between gap-2">
          {#if session.returnBlocked}
            <p role="alert" class="min-w-0 flex-1 basis-64 text-sm/5 text-pretty text-rose-700 dark:text-rose-400">
              {#if session.masksLost}
                {BROWSER_MASKS_LOST}
              {:else}
                Canopy couldn’t verify that private fields are clear.
                {#if session.targets.some((target) => target.canCloseTab)}
                  Finish or clear private forms, or close unused tabs from the tab list. Then try again.
                {:else}
                  Finish or clear private forms in every tab, then try again.
                {/if}
              {/if}
            </p>
          {:else}
            <p class="min-w-0 flex-1 basis-64 text-sm/5">Finish or clear private forms before you return control.</p>
          {/if}
          <Button
            variant="primary"
            disabled={session.returning || session.masksLost}
            onclick={() => (confirming = true)}>Return control</Button
          >
        </div>
      {/if}
    </div>
  </div>
</Dialog>

<Dialog bind:open={confirming} title="Return control?" dismissible={!session.returning}>
  <div class="grid gap-3 text-base/6 sm:text-sm/6">
    <p dir="ltr" class="font-medium wrap-anywhere">{site}</p>
    <p>
      On this site, the agent can read filtered text and use ordinary visible controls. It can follow links, click
      buttons and fill in fields that don’t ask for private data.
    </p>
    <p>
      {handoffId === "manual" ? "Any pending browser request stays open." : "This answers the browser request."}
      You handle payments. Returning control doesn’t confirm a payment.
    </p>
    <DialogActions>
      <Button data-autofocus disabled={session.returning} onclick={() => (confirming = false)}>Cancel</Button>
      <Button
        variant="primary"
        loading={session.returning}
        disabled={!session.controlled}
        onclick={() => session.returnBrowser()}>{session.returning ? "Returning control…" : "Return control"}</Button
      >
    </DialogActions>
  </div>
</Dialog>
