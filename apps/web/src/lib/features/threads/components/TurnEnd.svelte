<script lang="ts">
  import { providerLoginCommand, rejectedSignInLabel } from "@canopy/domain/provider-accounts";
  import { humanizeEnum, isEnumToken } from "@canopy/domain/humanize";
  import type { ui } from "@canopy/contracts";
  import { Provider, ProviderProfileKind } from "@canopy/contracts";
  import DeviceCode from "#lib/features/providers/DeviceCode.svelte";
  import { DeviceLogin, signsInFromApp } from "#lib/features/providers/device-login.svelte.ts";
  import SignInConfirm from "#lib/features/providers/SignInConfirm.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import FailureNotice from "#lib/features/failures/FailureNotice.svelte";
  import PolicyPause from "./PolicyPause.svelte";
  import ContinueWithProvider from "./ContinueWithProvider.svelte";
  import ThreadModelDialog from "./ThreadModelDialog.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import type { IconName } from "#lib/shared/ui/icons.ts";
  import { statusLook } from "#lib/shared/ui/status.ts";
  import { textTones } from "#lib/shared/ui/tone.ts";
  import { sendMessage } from "../api.ts";
  import { useThreadDirectory } from "../thread-directory.ts";
  import type { TurnResult } from "../thread-state.svelte.ts";
  import { turnReveal } from "../turn-reveal.svelte.ts";
  import TurnDetails from "./TurnDetails.svelte";
  import ReplySuggestions from "./ReplySuggestions.svelte";
  import { splitReplySuggestions } from "@canopy/domain/reply-suggestions";

  /**
   * How a turn ended. A turn that did not complete always shows its status, who interrupted it or where
   * its error came from (the platform or the harness) with the reason; one the system interrupted (e.g.
   * the worker restarted mid-turn) can be continued: a short message resumes the harness session.
   * "Completed" is the norm, so it is not shown. The rest is quiet (TurnDetails), revealed with the turn
   * (turn-reveal).
   */
  let { turn, result, answer }: { turn: ui.Turn; result: TurnResult | undefined; answer: string } = $props();
  const directory = useThreadDirectory();
  const replySource = $derived(turn.status === "completed" ? directory.replySource?.(turn.id) : undefined);
  const reply = $derived(replySource ? splitReplySuggestions(replySource.text) : undefined);
  const overview = useOverview();
  const thread = $derived(directory.thread(directory.currentId));
  const worker = $derived(thread ? overview.worker(thread.workerId) : undefined);
  const historical = $derived(directory.latestTurnId !== undefined && directory.latestTurnId !== turn.id);

  // A later message can fail before dispatch while the original pause still applies.
  const policyPaused = $derived(!turn.inherited && !turn.rewindId && thread?.policyPausedTurnId === turn.id);

  const instance = $derived(
    worker?.providerInstances.find(
      (i) => i.harness === thread?.provider && i.id === (thread.providerProfileId || "native"),
    ),
  );

  const proxy = $derived(instance?.kind === ProviderProfileKind.CLIPROXYAPI);

  // The gateway marks a login a turn's harness rejected; a retry would only fail the same way.
  const needsSignIn = $derived(
    instance?.account?.state === "expired" &&
      thread?.provider !== Provider.ANTIGRAVITY &&
      thread?.provider !== Provider.ACP,
  );

  const canSignIn = $derived(
    worker?.online &&
      !worker.nodeId &&
      !directory.readOnly &&
      !turn.inherited &&
      instance?.enabled &&
      instance.status?.synced !== false &&
      signsInFromApp(instance.harness, instance.kind),
  );

  const signInLabel = $derived(rejectedSignInLabel(instance?.account));

  const signInTarget = $derived(
    canSignIn && worker && instance ? `${worker.id}/${instance.harness}/${instance.id}/${instance.ownLogin}` : "",
  );

  const login = new DeviceLogin(() => ({
    harness: instance?.harness ?? Provider.UNSPECIFIED,
    id: instance?.id ?? "",
    workerId: worker?.id ?? "",
    account: instance?.account,
  }));

  $effect(() => login.settle());

  // Confirmation applies to the worker and login source shown when the user opened it.
  let confirming = $state("");

  async function startSignIn() {
    if (!signInTarget || confirming !== signInTarget) return;
    await login.start();

    if (login.code) confirming = "";
  }

  const providerHref = $derived(
    thread
      ? `/settings/providers?instance=${Provider[thread.provider]}:${encodeURIComponent(thread.providerProfileId || "native")}&worker=${encodeURIComponent(thread.workerId)}`
      : "/settings/providers",
  );

  let modelOpen = $state(false);

  const look = $derived(statusLook(turn.status));

  const icon = $derived<IconName>(
    turn.status === "completed"
      ? "check-circle"
      : turn.status === "failed"
        ? "x-circle"
        : turn.status === "interrupted"
          ? "stop"
          : "minus",
  );

  const reasons = new Map<string, string>([
    ["user", "by you"],
    ["interrupted", "by you"],
    ["drain", "worker draining"],
    ["worker_restart", "worker restarted"],
  ]);

  const reason = $derived(turn.interruptReason || result?.reason || "");

  // A known reason in words; a machine token (`process_exit`) humanized; prose as it is.
  const said = (value: string) =>
    reasons.get(value) ?? (isEnumToken(value) ? humanizeEnum(value).toLowerCase() : value);

  const detail = $derived.by(() => {
    if (turn.status === "failed") {
      const where =
        turn.errorSource === "harness" ? "Harness error" : turn.errorSource === "platform" ? "Platform error" : "";

      return [where, turn.error].filter(Boolean).join(": ");
    }

    if (turn.status === "interrupted" && turn.interruptSource === "system")
      return `by the system: ${said(reason) || "unknown reason"}`;

    // You know why you stopped it; what the harness logged then (e.g. Claude's "[ede_diagnostic] …") is in the hint.
    if (turn.status === "interrupted" && turn.interruptSource === "user") return "by you";

    return said(reason);
  });

  const canContinue = $derived(
    !directory.readOnly &&
      turn.status === "interrupted" &&
      turn.interruptSource === "system" &&
      !turn.inherited &&
      Boolean(directory.currentId),
  );

  let continuing = $state<"idle" | "sending" | "sent" | "error">("idle");

  const retryOptions = $derived.by(() => {
    if (historical || turn.status !== "failed") return;
    const selection = directory.composerSelection;

    if (!selection) return;
    const { model, effort, serviceTier } = selection.override;

    return { model: model ?? "", effort, serviceTier, providerSwitch: selection.target };
  });

  async function continueTurn() {
    if (
      (turn.status === "failed" ? !retryOptions : directory.sendBlockedReason) ||
      continuing === "sending" ||
      continuing === "sent"
    )
      return;
    continuing = "sending";

    try {
      await sendMessage(
        directory.currentId,
        turn.status === "failed"
          ? "Continue"
          : `Continue where you left off. Your previous turn was interrupted by the system (${reason || "unknown reason"}), not by me. Check what was already done before repeating anything with side effects.`,
        crypto.randomUUID(),
        retryOptions,
      );
      continuing = "sent";
    } catch {
      continuing = "error";
    }
  }

  turnReveal.listen();
</script>

<div class="grid gap-1" data-shown={turnReveal.shows(turn.id) || undefined}>
  {#if turn.status === "failed" && policyPaused}
    <PolicyPause {turn} />
  {:else if turn.status === "failed"}
    <FailureNotice
      message={turn.error}
      code={turn.errorCode}
      classification={turn.errorClass}
      authHint={canSignIn
        ? `${signInLabel}, then retry.`
        : thread?.provider === Provider.ANTIGRAVITY
          ? `Run ${providerLoginCommand("antigravity", instance?.account, worker?.os ?? "")} on the worker, then retry.`
          : "Use the worker’s sign-in command, then retry."}
      source={turn.errorSource}
      {historical}
      {proxy}
      {providerHref}
      retrying={continuing === "sending"}
      retryDisabled={continuing === "sent" || !retryOptions || (needsSignIn && !retryOptions.providerSwitch)}
      onsignin={canSignIn && !login.code ? () => (confirming = signInTarget) : undefined}
      signingIn={login.busy}
      signInLabel={canSignIn && !login.code ? signInLabel : "Open provider settings"}
      onretry={!directory.readOnly && !turn.inherited && thread?.status === "idle" ? continueTurn : undefined}
      onchangemodel={!directory.readOnly && !turn.inherited && thread ? () => (modelOpen = true) : undefined}
    >
      {#snippet continuation()}
        {#if thread?.canSwitchProvider && !thread.pendingProviderSelection && !directory.readOnly && !turn.inherited}
          <ContinueWithProvider {thread} {worker} turnId={turn.id} />
        {/if}
      {/snippet}
    </FailureNotice>
    {#if !historical && signInTarget && confirming === signInTarget && !login.code && worker && instance}
      <SignInConfirm
        harness={instance.harness}
        workerName={worker.name}
        linked={!instance.ownLogin}
        action={signInLabel}
        busy={login.busy}
        onstart={startSignIn}
        oncancel={() => (confirming = "")}
      />
    {/if}
    {#if !historical && login.code && worker}
      <DeviceCode
        {...login.code}
        url={login.code.url}
        workerName={worker.name}
        busy={login.busy}
        onsubmit={(code) => login.submit(code)}
      />
    {/if}
    {#if !historical && login.failure}<p role="alert" class="text-sm text-rose-700 dark:text-rose-400">
        {login.failure}
        <a href={providerHref} class="font-medium underline">Open provider settings</a>
      </p>{/if}
    {#if !historical && continuing === "sent"}<p role="status" class="text-sm text-zinc-500">Retry queued</p>{/if}
    {#if !historical && continuing === "error"}<p role="alert" class="text-sm text-rose-700 dark:text-rose-400">
        Could not queue the retry. Try again.
      </p>{/if}
  {:else if turn.status !== "completed"}
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm/5 sm:text-xs/5">
      <span class={["flex items-center gap-1 font-medium", textTones[look.tone]]}
        ><Icon name={icon} tone="inherit" class="size-3.5" />{look.label}</span
      >
      {#if detail}<span
          class={[
            "select-text",
            turn.status === "failed" ? "text-rose-700 dark:text-rose-400" : "text-zinc-500 dark:text-zinc-400",
          ]}
          title={turn.errorCode
            ? `Error code: ${turn.errorCode}`
            : turn.interruptSource === "user" && reason && reason !== "interrupted" && reason !== "user"
              ? reason
              : undefined}>{detail}</span
        >{/if}
      {#if canContinue}
        <button
          type="button"
          class="font-medium text-sky-700 hover:underline disabled:opacity-60 disabled:hover:no-underline dark:text-sky-400 desktop:not-disabled:cursor-pointer"
          disabled={Boolean(directory.sendBlockedReason) || continuing === "sending" || continuing === "sent"}
          title={directory.sendBlockedReason ?? "Send a message to resume this thread"}
          onclick={continueTurn}
        >
          {continuing === "sent"
            ? "Continuation queued"
            : continuing === "sending"
              ? "Continuing…"
              : continuing === "error"
                ? "Continue (retry)"
                : "Continue"}
        </button>
      {/if}
    </div>
  {/if}
  <TurnDetails
    {turn}
    {result}
    answer={reply?.text ?? answer}
    answerId={replySource?.itemId}
    hasReplies={Boolean(reply?.replies.length)}
  />
  {#if replySource}<ReplySuggestions source={replySource} class="pt-1" />{/if}
</div>
{#if modelOpen && thread}<ThreadModelDialog bind:open={modelOpen} {thread} {worker} />{/if}
