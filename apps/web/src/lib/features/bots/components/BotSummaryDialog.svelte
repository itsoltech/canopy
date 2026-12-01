<script lang="ts">
  import { onDestroy } from "svelte";
  import { bots } from "@canopy/contracts";
  import {
    botSummaryCopy as copy,
    botSummaryFailure,
    BotSummaryRequest,
    type BotSummaryState,
    botSummaryTimeoutMs,
  } from "@canopy/domain/bot-chat";
  import { HttpError, requestJson } from "#lib/shared/http.ts";
  import { decode } from "#lib/shared/wire.ts";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Markdown from "#lib/shared/ui/markdown/Markdown.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";

  let { botId, scope, disabled }: { botId: string; scope: string; disabled: boolean } = $props();
  let open = $state(false);
  let phase = $state<BotSummaryState>({ kind: "confirm" });
  const request = new BotSummaryRequest();

  onDestroy(() => request.close());

  export function show() {
    open = true;
  }

  function run() {
    if (disabled) return;
    void request.run(
      scope,
      () => crypto.randomUUID(),
      async (requestId, signal) =>
        decode(
          bots.SummarizeBotConversationResponseSchema,
          await requestJson("POST", `/api/bots/${botId}/summarize`, { requestId }, botSummaryTimeoutMs, signal),
        ).summary,
      (next) => (phase = next),
      (cause) => {
        if (!(cause instanceof HttpError)) return copy.error;

        return cause.status === 426 ? copy.unavailable : botSummaryFailure(cause.message);
      },
    );
  }
</script>

<Dialog
  bind:open
  title={phase.kind === "done" ? copy.success : phase.kind === "confirm" ? copy.title : copy.action}
  description={phase.kind === "confirm" ? copy.description : undefined}
  onexited={() => {
    if (phase.kind === "done") phase = { kind: "confirm" };
  }}
>
  {#if phase.kind === "done"}
    {#if phase.summary}<Markdown text={phase.summary} />{:else}<p class="text-sm text-muted">{copy.superseded}</p>{/if}
  {:else if phase.kind === "working"}
    <p role="status" class="flex items-center gap-2 text-sm text-muted"><Spinner />{copy.working}</p>
  {:else if phase.kind === "error"}
    <p role="alert" class="text-sm text-rose-700 dark:text-rose-400">{phase.message}</p>
  {/if}
  {#snippet footer()}
    <DialogActions>
      <Button data-autofocus onclick={() => (open = false)}>{phase.kind === "confirm" ? "Cancel" : "Close"}</Button>
      {#if phase.kind === "confirm"}
        <Button variant="danger" {disabled} onclick={run}>{copy.confirm}</Button>
      {:else if phase.kind === "error"}
        <Button variant="primary" {disabled} onclick={run}>Retry</Button>
      {/if}
    </DialogActions>
  {/snippet}
</Dialog>
