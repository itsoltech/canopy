<script lang="ts">
  import { create } from "@bufbuild/protobuf";
  import { ui } from "@canopy/contracts";
  import { onDestroy, tick } from "svelte";
  import { type ModelOption, instanceKeyOf, providerName } from "#lib/features/models/catalog.ts";
  import { useThreadModels } from "#lib/features/models/model-catalog.svelte.ts";
  import type { PendingMessage } from "#lib/features/drafts/pending-message.ts";
  import { switchTarget } from "#lib/features/models/thread-model-choice.ts";
  import ModelControls from "#lib/features/models/ModelControls.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import { sendComposerMessage } from "../send-composer-message.ts";
  import { useThreadDirectory } from "../thread-directory.ts";

  let { thread, worker, turnId }: { thread: ui.Thread; worker: ui.Worker | undefined; turnId: string } = $props();
  const directory = useThreadDirectory();
  const offer = useThreadModels(() => ({ thread, worker, allowSwitch: true }));

  const alternatives = $derived(
    offer.options.filter((o) => offer.current && instanceKeyOf(o) !== instanceKeyOf(offer.current)),
  );

  let open = $state(false);
  let modelOpen = $state(false);
  let option = $state.raw<ModelOption>();
  let effort = $state<string>();
  let serviceTier = $state<string>();
  let busy = $state(false);
  let sent = $state(false);
  let error = $state("");
  let pending = $state.raw<PendingMessage>();
  const lifetime = new AbortController();

  onDestroy(() => lifetime.abort());

  async function show() {
    open = true;

    if (pending) return;
    modelOpen = false;
    option = undefined;
    effort = undefined;
    serviceTier = undefined;
    error = "";
    // Open the picker above the dialog once its native modal has entered the top layer.
    await tick();

    if (open) modelOpen = true;
  }

  const available = $derived(option && alternatives.some((o) => option && instanceKeyOf(o) === instanceKeyOf(option)));

  async function submit(event: SubmitEvent) {
    event.preventDefault();

    if (busy || sent || !option || (!pending && !available)) return;
    busy = true;
    error = "";
    let uncertain = false;

    if (!pending) {
      const message = create(ui.SendMessageRequestSchema, {
        threadId: thread.id,
        clientRequestId: crypto.randomUUID(),
        model: option.model,
        effort: effort || option.defaultEffort || "",
        serviceTier: serviceTier ?? "",
        delivery: ui.MessageDelivery.QUEUE,
      });

      pending = {
        message,
        target: create(ui.SwitchThreadProviderRequestSchema, { ...switchTarget(thread, option, turnId), message }),
      };
    }

    try {
      const response = await sendComposerMessage(
        pending.message,
        pending.target,
        lifetime.signal,
        () => (uncertain = true),
      );

      sent = true;
      open = false;
      directory.messageSent?.(response);
    } catch (cause) {
      if (uncertain) error = "Canopy could not confirm delivery. Choose Continue to try again.";
      else {
        pending = undefined;
        error = cause instanceof Error ? cause.message : "Could not queue the continuation. Try again.";
      }
    } finally {
      busy = false;
    }
  }
</script>

{#if sent}
  <span class="text-sm text-muted" role="status">Continuation queued</span>
{:else if alternatives.length || pending}
  <Button size="sm" onclick={show}>Continue with…</Button>
{/if}

<Dialog
  bind:open
  title="Continue with another profile"
  description="The selected profile can read this thread’s earlier messages."
  dismissible={!busy}
>
  <form onsubmit={submit} class="grid gap-4">
    <fieldset disabled={busy || Boolean(pending)} class="flex min-w-0 flex-wrap items-center gap-2">
      {#if option}
        <span
          class="min-w-0 flex-auto truncate text-sm text-muted"
          title={providerName(option.provider) + " · " + option.profileName}
        >
          {providerName(option.provider)} · {option.profileName}
        </span>
      {/if}
      <ModelControls
        options={alternatives}
        bind:modelOpen
        bind:option
        bind:effort
        bind:serviceTier
        showSpeed
        workerId={thread.workerId}
      />
    </fieldset>
    {#if error}<Alert tone="error">{error}</Alert>{/if}
    <DialogActions>
      <Button disabled={busy} onclick={() => (open = false)}>Cancel</Button>
      <Button type="submit" variant="primary" loading={busy} disabled={!pending && !available}>Continue</Button>
    </DialogActions>
  </form>
</Dialog>
