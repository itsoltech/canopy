<script lang="ts">
  import { playful } from "#lib/features/playful/mode.ts";
  import { commitCommand } from "@canopy/client-state/playful";
  import { modelPickerAside, showAside } from "#lib/features/playful/aside.svelte.ts";
  import { clone, create, equals } from "@bufbuild/protobuf";
  import { type PermissionMode, ui } from "@canopy/contracts";
  import { canSendDuringVoice } from "@canopy/client-state/composer-voice";
  import type { VoiceSession } from "#lib/features/voice/voice-session.svelte.ts";
  import DraftPersistence from "#lib/features/drafts/DraftPersistence.svelte";
  import DraftActions from "#lib/features/drafts/DraftActions.svelte";
  import DraftMoveNotice from "#lib/features/drafts/DraftMoveNotice.svelte";
  import PendingDraft from "#lib/features/drafts/PendingDraft.svelte";
  import type { ClassValue } from "svelte/elements";
  import { trimValue } from "#lib/features/mentions/editor.ts";
  import { toWire, useQuoteDrafts } from "#lib/features/quotes/quote-drafts.svelte.ts";
  import { HttpError } from "#lib/shared/http.ts";
  import { MentionSources } from "#lib/features/mentions/sources.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { agentRolesEnabled, hasRoleMentions, ROLE_MENTIONS_OFF } from "#lib/features/agent-roles/enabled.ts";
  import { type ModelOption } from "#lib/features/models/catalog.ts";
  import {
    composerModelThread,
    modelSettings,
    switchTarget,
    threadModelChoice,
  } from "#lib/features/models/thread-model-choice.ts";
  import { profileSteerSupport, supportsThreadSteer } from "@canopy/domain/harnesses";
  import { useModelCatalog, useThreadModels } from "#lib/features/models/model-catalog.svelte.ts";
  import ModelControls from "#lib/features/models/ModelControls.svelte";
  import WorkerHoverCard from "#lib/features/overview/WorkerHoverCard.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import PillText from "#lib/shared/ui/PillText.svelte";
  import { interruptThread, type Delivery } from "../api.ts";
  import { sendComposerMessage } from "../send-composer-message.ts";
  import { confirmComposerSend } from "#lib/features/drafts/pending-message.ts";
  import { providerLabel, type PermissionDisplayMode } from "../labels.ts";
  import type { QueuedComposerProps } from "../queued-composer-edit.ts";
  import QueuedMessageComposer from "./QueuedMessageComposer.svelte";
  import ComposerBox from "./ComposerBox.svelte";
  import ThreadAdvisorPicker from "./ThreadAdvisorPicker.svelte";
  import type { TimelineEntry } from "../thread-types.ts";
  import { contextDraft } from "#lib/features/github/context-draft.svelte.ts";
  import { tick, untrack, type Snippet } from "svelte";
  import { page } from "$app/state";
  import type { ComposerActivity } from "./composer-compaction.ts";
  import type { WebComposerDraft } from "#lib/features/drafts/state.svelte.ts";
  import ComposerContextRow from "./ComposerContextRow.svelte";
  import AccountConfigNotices from "#lib/features/computers/AccountConfigNotices.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { computerName } from "@canopy/domain/computer-presence";
  import { registerUnsentWork } from "#lib/features/workers/unsent-work.ts";
  import type { ComposerConnection } from "@canopy/client-state/composer-connection";
  import { useThreadRewind } from "../rewind-state.svelte.ts";
  import { ComposerRewind } from "../composer-rewind.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import { useThreadDirectory } from "../thread-directory.ts";
  import ContextIndicator from "./ContextIndicator.svelte";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { sandboxShellUnavailable, threadSandboxRefusal } from "../sandbox-profiles.ts";

  /**
   * Message box of a thread. Each send carries an idempotency key, so a retried send never runs
   * twice. While a turn runs, a typed message is steered into it (Enter) or queued for the next turn
   * (Mod+Enter or the send button's menu), and the empty box offers Stop. Between turns it offers
   * Continue. `onsent` gets the queued turn or the steer so the page shows it before the stream does.
   * The model picker edits the draft. A send to another profile queues its turn at the session boundary.
   * Under the box: where the thread runs (hover for the worker).
   * Attachments (paperclip, drop, paste): badges in the text, uploaded as they are added, sent with the message at
   * their places. Files reach the worker before the message enters a turn, including when steered.
   * Mentions ("/", "$", "@", "#"; docs/ui-api.md "Wzmianki") come from the thread's worker and folder; "/goal" is
   * the platform's command: the rest of the message becomes the thread's goal.
   * Quotes (Cite on the agent's output; docs/ui-api.md "Cytaty") are atomic inline tokens at the caret;
   * their ranges go with the message (steered too). A message may be quotes alone.
   */
  let {
    thread,
    voice,
    editing,
    onsave,
    oncancel,
    saved = $bindable(),
    permissions,
    reviewAccess,
    savingPermissions,
    permissionMode,
    permissionDisplayMode,
    worker,
    running,
    recoveryQueued,
    runningTurnId,
    oncancelstart,
    advisorConsultation,
    onconsultation,
    connection,
    disabled = false,
    note,
    onsent,
    ongoal,
    compact = false,
    panelsLabel,
    onexpand,
    class: className,
  }: QueuedComposerProps & {
    thread: ui.Thread;
    voice: { button: Snippet<[boolean]>; bar: Snippet; session: VoiceSession | undefined };
    saved: WebComposerDraft;
    permissions: Snippet<[boolean]>;
    reviewAccess: Snippet<[ModelOption, boolean]>;
    savingPermissions: boolean;
    permissionMode: PermissionMode;
    permissionDisplayMode: PermissionDisplayMode;
    worker: ui.Worker | undefined;
    running: boolean;
    recoveryQueued: boolean;
    runningTurnId?: string | undefined;
    oncancelstart?: (() => Promise<void>) | undefined;
    advisorConsultation?: TimelineEntry | undefined;
    onconsultation?: ((id: string) => void) | undefined;
    connection?: ComposerConnection | undefined;
    disabled?: boolean;
    note?: string | undefined;
    onsent?: ((response: ui.SendMessageResponse) => void) | undefined;
    /** Offers "Set a goal" in the composer's "+" menu. */
    ongoal?: (() => void) | undefined;
    compact?: boolean;
    panelsLabel?: string;
    onexpand?: ((activity?: ComposerActivity) => void) | undefined;
    class?: ClassValue;
  } = $props();

  const forMessage = $derived(composerModelThread(thread));
  const offer = useThreadModels(() => ({ thread: forMessage, worker, allowSwitch: true }));
  const catalogs = useModelCatalog();

  const settings = useSettings();
  const overview = useOverview();
  const directory = useThreadDirectory();

  const mine = $derived(saved.choices);

  const selected = $derived(threadModelChoice(forMessage, offer.options, mine, worker, catalogs.of(thread.workerId)));
  const option = $derived(selected.option?.option);

  const override = $derived({
    model: option?.model,
    effort: selected.effort,
    serviceTier: selected.serviceTier,
    permissionMode,
  });

  const target = $derived(selected.switching && option ? switchTarget(thread, option) : undefined);
  const modelPicker = modelPickerAside(() => ({ thread: thread.id, key: option?.key }));

  function pickModel(next: ModelOption | undefined) {
    if (!next) return;

    modelPicker.select(next.key);
    saved.choices = { ...mine, ...modelSettings(next, selected) };
  }

  let box = $state<ComposerBox>();

  export const focusEnd = () => box?.focus(true);

  $effect(() => {
    const pending = contextDraft.pending;

    // Native modal focus makes the thread editor inert until the PR sheet is removed.
    if (!box || pending?.threadId !== thread.id || page.url.searchParams.has("pr")) return;
    const composer = box;
    untrack(() => {
      contextDraft.pending = undefined;
      void tick()
        .then(() => composer.acceptContext(pending.context))
        .catch(() => {
          error = "Could not add PR context. Remove an attachment, then retry.";
        });
    });
  });

  const rolesOn = $derived(
    thread.projectId &&
      overview?.project(thread.projectId)?.kind !== "scratch" &&
      agentRolesEnabled(settings.threadDefaults, settings.projectDefaults(thread.projectId)),
  );

  // The thread's worker, provider and folder (a side thread has its own); "#" offers every thread but this one.
  const sources = new MentionSources(
    () => (thread.runtime === "worker" && thread.workerId ? { threadId: thread.id } : undefined),
    () => thread.id,
    undefined,
    // Only a main thread delegates to project roles, while the project has them on; side and sandboxed threads do not.
    () =>
      rolesOn && thread.runtime === "worker" && thread.workerId && !thread.parentThreadId && !thread.sandboxProfile
        ? thread.nodeId
          ? { threadId: thread.id }
          : { projectId: thread.projectId }
        : undefined,
  );

  const draft = $derived(saved.files);
  const sandboxBound = $derived(Boolean(thread.sandboxProfile));
  const sandboxRefusal = $derived(selected.switching ? undefined : threadSandboxRefusal(forMessage, worker));

  const pendingSandboxBlocked = $derived(
    Boolean(
      sandboxBound &&
      saved.pendingSend &&
      (saved.pendingSend.delivery === ui.MessageDelivery.STEER || saved.pendingSend.text.startsWith("!")),
    ),
  );

  const targetProblem = $derived(
    selected.unavailable
      ? "The selected profile is unavailable. Choose another model."
      : !rolesOn && hasRoleMentions(saved.mentions)
        ? ROLE_MENTIONS_OFF
        : undefined,
  );

  const threadCanSteer = $derived(
    supportsThreadSteer({
      provider: thread.provider,
      workerSupportsAcpSteer: worker?.acpSteer,
      profileSupportsSteer: profileSteerSupport(
        catalogs.of(thread.workerId),
        thread.provider,
        thread.providerProfileId,
      ),
    }),
  );

  const queueOnly = $derived(
    sandboxBound || !threadCanSteer || selected.switching || Boolean(thread.pendingProviderSelection),
  );

  const shellUnavailable = $derived(sandboxBound ? sandboxShellUnavailable : undefined);

  const quoteDrafts = useQuoteDrafts();
  const quotes = $derived(quoteDrafts.list(thread.id));
  const rewind = useThreadRewind();

  const editorRewind = $derived(new ComposerRewind(saved));

  $effect(() => rewind?.().connect(() => !editing && !sending && !saved.locked && !draft.blocker));

  $effect(() => {
    const state = rewind?.();
    const restored = state?.draft;

    if (!state || !restored || editing || saved.locked || draft.blocker) return;
    untrack(() => {
      editorRewind.load(restored);
      state.draft = undefined;
      void tick().then(() => box?.focus());
    });
  });

  let sending = $state(false);
  let savingAdvisor = $state(false);
  const draftSwapBlocked = $derived(saved.locked || Boolean(draft.blocker) || Boolean(rewind?.().busy));
  let waiting = $state(false);

  $effect(() => registerUnsentWork(() => !!saved.text.length || !!draft.attached.length || !!quotes.length || sending));

  const homeName = $derived(thread.nodeId ? computerName(overview?.computer(thread.nodeId)) : "this computer");

  let stopping = $state(false);
  let cancellingStart = $state(false);
  let error = $state<string | undefined>(undefined);
  let composerAvailable = $state(true);
  const scopeId = $derived(thread.id);
  const lifetime = $derived({ threadId: scopeId, controller: new AbortController() });

  $effect(() =>
    directory.bindComposerSelection?.({
      model: (id) =>
        id === thread.id && option && !selected.unavailable ? modelSettings(option, selected) : undefined,
      message(id) {
        if (
          id !== thread.id ||
          editing ||
          disabled ||
          !composerAvailable ||
          saved.locked ||
          sending ||
          savingPermissions ||
          savingAdvisor ||
          selected.unavailable ||
          sandboxRefusal ||
          (selected.switching && !target)
        )
          return undefined;

        return { override, target };
      },
    }),
  );

  $effect(() => {
    const current = connection;

    const update = () => {
      composerAvailable = current?.composerAvailable ?? true;
    };

    update();

    return current?.subscribe(update);
  });

  $effect(() => {
    const { controller } = lifetime;

    return () => controller.abort();
  });

  /** What happened to the last message when it did not go the way it was sent (a steer that became a turn). */
  let outcome = $state<string | undefined>(undefined);

  const deliveryStatus = $derived(sending && waiting ? `Still waiting for ${homeName}…` : outcome);

  // While a turn runs Enter steers, or queues when queueing is on (Settings, the queue panel's menu).
  const primary = $derived(queueOnly ? "queue" : (settings?.runningDelivery ?? "steer"));

  function submit(event: SubmitEvent) {
    event.preventDefault();
    void send(running ? primary : "queue");
  }

  async function send(action: Delivery | "continue" | "retry") {
    const composer = saved;
    const pending = composer.pendingSend;

    if (
      sending ||
      directory.replySuggestions?.sending ||
      composer.preparing ||
      composer.pendingForm ||
      savingPermissions ||
      savingAdvisor ||
      disabled ||
      !composerAvailable
    )
      return;

    if (
      action === "retry"
        ? !pending || !composer.deliveryChecked || composer.reconciling || pendingSandboxBlocked
        : pending
    )
      return;

    const trimmed = trimValue({ text: composer.text, mentions: composer.mentions, quotes });
    const text = composer.text.trimStart().startsWith("!") ? composer.text.trimEnd() : trimmed.text;
    const hasContent = Boolean(text || draft.attached.length || quotes.length);
    const continuation = action === "continue";
    const delivery = action === "steer" || pending?.delivery === ui.MessageDelivery.STEER ? "steer" : "queue";

    if (
      !pending &&
      ((continuation ? running || hasContent : !hasContent) ||
        targetProblem ||
        sandboxRefusal ||
        (sandboxBound && (delivery === "steer" || text.startsWith("!"))))
    )
      return;

    if (!pending && draft.blocker) {
      error = draft.blocker;

      return;
    }

    const sentOverride = { ...override, playfulMode: !continuation && playful.enabled };
    const sentTarget = target;
    const session = voice.session?.state === "idle" ? undefined : voice.session;
    const threadId = thread.id;
    const sentQuotes = trimmed.quotes ?? [];

    const outgoing = {
      text: continuation || (pending && !hasContent) ? "Continue" : text,
      attachmentIds: draft.ids,
      mentions: composer.files.wire(trimmed.mentions),
      quotes: sentQuotes.map((q) => create(ui.QuoteSchema, toWire(q))),
    };

    const sameInput =
      !pending ||
      equals(ui.SendMessageRequestSchema, pending, create(ui.SendMessageRequestSchema, { ...pending, ...outgoing }));

    const sentContent = sameInput ? clone(ui.ComposerDraftContentSchema, composer.content()) : undefined;
    const attempt = new AbortController();
    const view = lifetime;
    const signal = attempt.signal;
    composer.pendingAbort = () => attempt.abort();
    sending = true;
    composer.preparing = true;
    waiting = false;
    error = undefined;
    outcome = undefined;

    try {
      let request = pending;

      if (!request) {
        const published = await composer.publishForSend();
        request = create(ui.SendMessageRequestSchema, {
          threadId,
          ...outgoing,
          clientRequestId: composer.requestId,
          ...sentOverride,
          delivery: delivery === "steer" ? ui.MessageDelivery.STEER : ui.MessageDelivery.QUEUE,
          draftId: published?.id ?? "",
          draftRevision: published?.revision ?? 0n,
        });
        await composer.beginSend(
          request,
          sentTarget && create(ui.SwitchThreadProviderRequestSchema, { ...sentTarget, message: request }),
        );
      }

      if (session && (composer.pending?.target || !canSendDuringVoice(thread, request))) session.close();

      const response = await sendComposerMessage(request, composer.pending?.target, signal, () => {
        waiting = true;
      });

      if (sentContent) sentContent.clientRequestId = request.clientRequestId;
      confirmComposerSend(composer, saved, request, sentContent);

      if (signal.aborted || view.controller.signal.aborted) return;
      onsent?.(response);

      if (!response.deliveryNote && commitCommand(request.text)) showAside(threadId, "commit", playful.line("commit"));

      if (response.goal) outcome = `Goal set: ${response.goal.objective}`;

      // Steered while the turn was ending: the gateway queued it as the next turn.
      if (delivery === "steer" && response.turn)
        outcome = response.deliveryNote || "The turn ended. Your message runs as the next turn.";

      // Only the quotes that went: one cited while the message was on its way stays for the next.
      if (sameInput) for (const quote of sentQuotes) quoteDrafts.remove(threadId, quote.id);
    } catch (e) {
      const canceled = signal.aborted || view.controller.signal.aborted;

      if (e instanceof HttpError && ![408, 502, 503, 504].includes(e.status))
        composer.cancelSend(e.status === 409 || e.status === 404);

      if (!canceled && !composer.pendingSend) error = e instanceof Error ? e.message : String(e);
    } finally {
      composer.pendingAbort = undefined;
      composer.preparing = false;
      void composer.reconcile();

      if (!view.controller.signal.aborted) sending = false;
    }
  }

  async function interrupt() {
    if (stopping || disabled) return;
    const turnId = runningTurnId;
    const threadId = thread.id;
    const signal = lifetime.controller.signal;
    stopping = true;
    error = undefined;

    try {
      await connection?.waitUntilLive(signal);

      if (disabled || !running || turnId !== runningTurnId) return;
      await interruptThread(threadId);
    } catch (e) {
      if (!signal.aborted) error = e instanceof Error ? e.message : String(e);
    } finally {
      stopping = false;
    }
  }

  async function cancelStart() {
    if (disabled || !composerAvailable || !oncancelstart || cancellingStart) return;
    const signal = lifetime.controller.signal;
    cancellingStart = true;
    error = undefined;

    try {
      await oncancelstart();
    } catch (e) {
      if (!signal.aborted) error = e instanceof Error ? e.message : String(e);
    } finally {
      cancellingStart = false;
    }
  }
</script>

<DraftPersistence draft={saved} />

{#if editing && onsave && oncancel}
  {#key editing.id}
    <QueuedMessageComposer
      turn={editing}
      {thread}
      {worker}
      {sources}
      {onsave}
      {oncancel}
      rolesEnabled={Boolean(rolesOn)}
      disabled={disabled || !composerAvailable}
      {note}
      bind:box
      class={className}
    />
  {/key}
{:else}
  <form class={["grid grid-cols-1 gap-2", className]} onsubmit={submit}>
    {#if rewind?.().busy}<p class="text-sm/5 text-muted" role="status">Editing this thread…</p>{/if}
    {#if rewind?.().error}
      <Alert tone="error"
        >{rewind?.().error}{#if rewind?.().canRetry}<Button
            variant="ghost"
            size="sm"
            onclick={() => void rewind?.().retry()}>Retry</Button
          >{/if}</Alert
      >
    {/if}
    {#if editorRewind.saved.length}
      <div class="flex flex-wrap items-center gap-2 text-sm/5 text-muted">
        <span>Your previous draft is saved.</span><Button
          variant="ghost"
          size="sm"
          disabled={draftSwapBlocked}
          onclick={() => {
            if (draftSwapBlocked) return;
            editorRewind.swap();
            void tick().then(() => box?.focus());
          }}>Swap drafts</Button
        >
      </div>
    {/if}
    {#if error}<Alert tone="error">{error}</Alert>{/if}
    {#if worker?.memoryPressure}
      {@const computer = worker.name || worker.hostname}
      <div data-feed-edge>
        {#snippet cancelAction()}
          <Button size="sm" disabled={disabled || !composerAvailable} loading={cancellingStart} onclick={cancelStart}>
            Cancel start
          </Button>
        {/snippet}
        <Alert tone="warning" actions={oncancelstart ? cancelAction : undefined}>
          {computer ? `“${computer}” is low on memory.` : "The computer running this thread is low on memory."}
          New turns wait in the queue and start automatically when memory frees up.
        </Alert>
      </div>
    {/if}
    {#if !disabled && !saved.pendingSend && targetProblem}<Alert tone="warning">{targetProblem}</Alert>{/if}
    {#if !disabled && sandboxRefusal}<Alert tone="warning" title="Saved sandbox profile unavailable">
        {sandboxRefusal}
      </Alert>{/if}
    <ComposerBox
      bind:this={box}
      header={voice.bar}
      shell
      {shellUnavailable}
      {compact}
      {panelsLabel}
      {onexpand}
      bind:value={saved.text}
      bind:mentions={saved.mentions}
      {sources}
      placeholder={running
        ? queueOnly
          ? "Queue a message for the next turn…"
          : "Steer the agent, or queue for the next turn…"
        : "Ask anything…"}
      disabled={disabled || sending || !composerAvailable || directory.replySuggestions?.sending}
      readonly={saved.locked}
      stopDisabled={disabled}
      canSend={!saved.locked && !savingPermissions && !savingAdvisor && !sandboxRefusal && !targetProblem}
      {sending}
      {stopping}
      onstop={running ? interrupt : undefined}
      oncontinue={thread.policyPausedTurnId || recoveryQueued || (saved.locked && !sending)
        ? undefined
        : () => void send("continue")}
      queueNext={running && queueOnly}
      onqueue={running && !queueOnly ? () => void send("queue") : undefined}
      {primary}
      onalternate={running && !queueOnly ? () => void send("steer") : undefined}
      {draft}
      blockedReason={disabled
        ? note
        : savingPermissions
          ? "Changing permissions…"
          : savingAdvisor
            ? "Saving advisor…"
            : saved.pendingSend
              ? undefined
              : (targetProblem ?? sandboxRefusal)}
      deliveryNotice={outcome}
      elementCount={quotes.length}
      quoteKey={thread.id}
      fileThreadId={thread.id}
      idleSince={panelsLabel || error || recoveryQueued || worker?.memoryPressure
        ? undefined
        : playful.idleSince(thread)}
      {ongoal}
    >
      {#snippet drafts()}<DraftActions
          draft={saved}
          disabled={disabled || saved.locked || Boolean(rewind?.().busy)}
        />{/snippet}
      {#snippet controls()}
        {#snippet advisor()}
          <ThreadAdvisorPicker
            {thread}
            {worker}
            consultation={advisorConsultation}
            {onconsultation}
            disabled={disabled || !composerAvailable || saved.locked || sending}
            bind:saving={savingAdvisor}
          />
        {/snippet}
        {#if option || offer.options.length}
          <ModelControls
            adaptive
            unified={settings.tipsEnabled}
            permissions={panelPermissions}
            permissionMode={permissionDisplayMode}
            disabled={disabled || saved.locked}
            options={offer.options}
            bind:modelOpen={modelPicker.open}
            bind:option={() => option, pickModel}
            bind:effort={
              () => selected.effort || undefined, (next) => (saved.choices = { ...mine, effort: next ?? "" })
            }
            bind:serviceTier={
              () => selected.serviceTier, (next) => (saved.choices = { ...mine, serviceTier: next ?? "" })
            }
            inheritedServiceTier={selected.switching ? undefined : forMessage.serviceTier}
            showSpeed
            inherited={selected.switching ? undefined : forMessage.effort || undefined}
            workerId={thread.workerId}
            class="flex-1 justify-end"
            after={thread.runtime === "worker" ? advisor : undefined}
          />
        {:else}
          <PillText class="flex-1 text-right">{providerLabel(thread.provider)}</PillText>
          {#if thread.runtime === "worker"}{@render advisor()}{/if}
        {/if}
      {/snippet}
      {#snippet context()}
        {#if !selected.switching}{@render voice.button(
            !composerAvailable || sending || savingPermissions || savingAdvisor || Boolean(sandboxRefusal),
          )}{/if}
        <ContextIndicator mode={devicePreferences.values.contextDisplay} usage={thread.contextUsage} />
      {/snippet}
      {#snippet meta()}
        <ComposerContextRow
          permissionControl={!option && !offer.options.length
            ? fallbackPermissions
            : settings.tipsEnabled
              ? undefined
              : panelPermissions}
          reviewControl={option && thread.runtime === "worker" ? review : undefined}
        >
          {#snippet computerControl()}
            <DraftMoveNotice draft={saved}>
              <!-- Delivery feedback shares the location slot so it never adds a blank row below the composer. -->
              <div class="relative w-full min-w-0">
                <div class:invisible={Boolean(deliveryStatus)}>
                  <WorkerHoverCard {worker} {note} class="max-w-full" />
                </div>
                <p
                  class="absolute inset-0 flex min-w-0 items-center"
                  class:pointer-events-none={!deliveryStatus}
                  title={deliveryStatus}
                  aria-hidden="true"
                >
                  <span class="truncate">{deliveryStatus ?? ""}</span>
                </p>
              </div>
            </DraftMoveNotice>
          {/snippet}
        </ComposerContextRow>
      {/snippet}
    </ComposerBox>
    <!-- Keep announcements mounted even when the metadata folds in the compact composer. -->
    <p class="sr-only" role="status" aria-atomic="true">{deliveryStatus ?? (sending ? "Sending…" : "")}</p>
  </form>
  <PendingDraft
    draft={saved}
    onretry={() => void send("retry")}
    retryDisabled={disabled || !composerAvailable || savingPermissions || savingAdvisor || pendingSandboxBlocked}
  />
{/if}
<AccountConfigNotices section="composer" />

{#snippet review()}
  {#if option}{@render reviewAccess(option, !queueOnly)}{/if}
{/snippet}

{#snippet panelPermissions()}
  <fieldset disabled={disabled || sending} class="contents">{@render permissions(true)}</fieldset>
{/snippet}

{#snippet fallbackPermissions()}
  <fieldset disabled={disabled || sending} class="contents">{@render permissions(false)}</fieldset>
{/snippet}
