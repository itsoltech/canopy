<script lang="ts">
  import type { MessageInitShape } from "@bufbuild/protobuf";
  import { ui } from "@canopy/contracts";
  import { appUpdateAvailable, bulkUpdatesAvailable } from "@canopy/domain/release/update-plan";
  import { homeAppComputer } from "@canopy/domain/release/update-actions";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import { rise } from "#lib/shared/ui/motion.ts";
  import type { ButtonVariant } from "#lib/shared/ui/button.ts";
  import AppUpdateConfirmation from "./AppUpdateConfirmation.svelte";
  import type { UpdatesState } from "./updates.svelte.ts";

  /**
   * Update all, Cancel updates, or Retry. Reserve space for the changing label and spinner.
   */
  let {
    updates,
    request = { action: "update_all" },
    variant = "secondary",
    allLabel = "Update all",
    class: className,
  }: {
    updates: UpdatesState;
    request?: MessageInitShape<typeof ui.ManageUpdatesRequestSchema>;
    variant?: ButtonVariant;
    allLabel?: string;
    class?: ClassValue;
  } = $props();

  let confirming = $state(false);
  const snapshot = $derived(updates.snapshot);
  const running = $derived(updates.run?.state === "running");
  const starting = $derived(!!updates.optimistic && !!updates.pending && updates.pending !== "check");
  const retry = $derived(request.action === "retry_step" || request.action === "retry_failed");
  const bulk = $derived(request.action === "update_all");
  const cancelling = $derived(bulk && updates.pending === "cancel_update_run");
  const cancel = $derived(bulk && running && !!snapshot?.canCancelUpdateRun && !!snapshot.run?.id);
  const local = $derived(snapshot && homeAppComputer(snapshot));

  const restarts = $derived(
    request.action === "retry_step"
      ? snapshot?.run?.steps[request.updateStepIndex ?? 0]?.kind === "app"
      : request.action === "retry_failed"
        ? !!snapshot?.run?.steps.some((step) => step.kind === "app" && ["failed", "blocked"].includes(step.state))
        : snapshot?.appUpdateSupported && appUpdateAvailable(snapshot.app),
  );

  const idleLabel = $derived(request.action === "retry_failed" ? "Retry failed" : retry ? "Retry" : allLabel);
  const busy = $derived(cancelling || starting || (running && !cancel));

  const label = $derived(
    cancelling ? "Cancelling…" : cancel ? "Cancel updates" : starting ? "Starting…" : running ? "Updating…" : idleLabel,
  );

  function act() {
    if (cancelling || updates.gatewayTransition) return;

    if (cancel && snapshot?.run)
      void updates.manage({ action: "cancel_update_run", desktopRequestId: snapshot.run.id });
    else if (restarts && local) confirming = true;
    else void updates.manage(request);
  }
</script>

{#if !updates.gatewayTransition && (retry || cancelling || running || starting || (snapshot && bulkUpdatesAvailable(snapshot)))}
  <Button
    size="sm"
    variant={cancel || cancelling ? "secondary" : variant}
    aria-label={label}
    aria-busy={busy || undefined}
    aria-disabled={cancelling || undefined}
    disabled={!cancelling && (busy || !!updates.pending || !updates.writable)}
    onclick={act}
    class={[className, cancelling && "cursor-wait opacity-50"]}
  >
    <span class="inline-grid place-items-center *:col-start-1 *:row-start-1" aria-hidden="true">
      <span class="invisible">{idleLabel}</span>
      <span class="invisible pl-5">Updating…</span>
      {#if bulk}
        <span class="invisible">Cancel updates</span>
        <span class="invisible pl-5">Cancelling…</span>
      {/if}
      {#key label}<span class="inline-flex items-center gap-1" in:rise out:rise>
          {#if busy}<Spinner />{/if}{label}
        </span>{/key}
    </span>
  </Button>
{/if}
{#if local}<AppUpdateConfirmation bind:open={confirming} computer={local} {updates} {request} />{/if}
