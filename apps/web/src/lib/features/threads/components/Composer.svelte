<script lang="ts">
  import { InteractionKind, PermissionMode, Provider, ui } from "@canopy/contracts";
  import { canStartThreadVoice, voicePermissionProblem } from "@canopy/client-state/composer-voice";
  import { profileSteerSupport, supportsThreadSteer } from "@canopy/domain/harnesses";
  import { usageBillingNotice, usageWarningWindows } from "@canopy/domain/provider-usage";
  import { onDestroy, onMount, tick, untrack, type Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import type { ComposerActivity } from "./composer-compaction.ts";
  import { codexVoiceMode } from "#lib/features/voice/realtime-voice.ts";
  import VoiceButton from "#lib/features/voice/VoiceButton.svelte";
  import VoiceBar from "#lib/features/voice/VoiceBar.svelte";
  import { useVoiceSession } from "#lib/features/voice/voice-session.svelte.ts";
  import { newThreadVoice } from "../new-thread-voice.svelte.ts";
  import ComposerTop from "./ComposerTop.svelte";
  import type { QueuedComposerProps } from "../queued-composer-edit.ts";
  import { useReportDraft } from "#lib/features/preview/report-draft.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { useThreadDirectory } from "../thread-directory.ts";
  import { useTurnFollowUps } from "../turn-follow-ups.svelte.ts";
  import MessageComposer from "./MessageComposer.svelte";
  import ComposerUsageWarning from "./ComposerUsageWarning.svelte";
  import type { ModelOption } from "#lib/features/models/catalog.ts";
  import { useModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
  import { composerModelThread } from "#lib/features/models/thread-model-choice.ts";
  import QuestionForm from "./interactions/QuestionForm.svelte";
  import { answerInteraction } from "../api.ts";
  import { QuestionSession } from "./interactions/question-session.svelte.ts";
  import { create } from "@bufbuild/protobuf";
  import { webDrafts } from "#lib/features/drafts/local.svelte.ts";
  import { draftLimits } from "#lib/features/attachments/draft.svelte.ts";
  import { useQuoteDrafts } from "#lib/features/quotes/quote-drafts.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { observedPermission } from "../labels.ts";
  import ComposerAccess from "./ComposerAccess.svelte";
  import { ComposerPermissionsState } from "./composer-permissions.svelte.ts";
  import ComposerPermissions from "./ComposerPermissions.svelte";
  import FullAccessConfirm from "./FullAccessConfirm.svelte";
  import type { ComposerConnection } from "@canopy/client-state/composer-connection";
  import type { TimelineEntry } from "../thread-types.ts";
  import PluginPoint from "#lib/features/plugins/host/PluginPoint.svelte";

  let {
    thread,
    worker,
    running,
    recoveryQueued,
    editing,
    onsave,
    oncancel,
    runningTurn,
    oncancelstart,
    advisorConsultation,
    onconsultation,
    onturn,
    connection,
    disabled = false,
    note,
    onsent,
    ongoal,
    onpermissions,
    top,
    status,
    questions = [],
    compact = false,
    panelsLabel,
    onexpand,
    onfocuschange,
    class: className,
  }: QueuedComposerProps & {
    thread: ui.Thread;
    worker: ui.Worker | undefined;
    running: boolean;
    recoveryQueued: boolean;
    runningTurn?: ui.Turn | undefined;
    oncancelstart?: (() => Promise<void>) | undefined;
    advisorConsultation?: TimelineEntry | undefined;
    onconsultation?: ((id: string) => void) | undefined;
    onturn?: (turn: ui.Turn) => void;
    connection?: ComposerConnection | undefined;
    disabled?: boolean;
    note?: string | undefined;
    onsent?: ((response: ui.SendMessageResponse) => void) | undefined;
    ongoal?: (() => void) | undefined;
    onpermissions?: (() => void) | undefined;
    top?: Snippet | undefined;
    status?: Snippet | undefined;
    questions?: ui.Interaction[];
    class?: ClassValue;
    compact?: boolean;
    panelsLabel?: string;
    onexpand?: (activity?: ComposerActivity) => void;
    onfocuschange?: (focused: boolean) => void;
  } = $props();

  const directory = useThreadDirectory();
  const settings = useSettings();
  const catalogs = useModelCatalog();

  const voice = useVoiceSession("thread", () =>
    thread.provider === Provider.CODEX &&
    thread.runtime === "worker" &&
    thread.workerId &&
    thread.providerThreadId &&
    !thread.pendingProviderSelection
      ? thread.id
      : undefined,
  );

  // Keep the outgoing composer's draft alive while its keyed feed transitions out.
  let saved = $state.raw(
    untrack(() => webDrafts.get(create(ui.ComposerDraftTargetSchema, { threadId: thread.id }), draftLimits(settings))),
  );

  $effect.pre(() => {
    saved = webDrafts.get(create(ui.ComposerDraftTargetSchema, { threadId: thread.id }), draftLimits(settings));
  });

  const permissions = new ComposerPermissionsState(() => ({ thread, worker, running, runningTurn, saved, onturn }));

  let fullAccessTarget = $state<{ threadId: string; turnId: string | undefined }>();

  const pendingFullAccess = $derived(
    !disabled && fullAccessTarget?.threadId === thread.id && fullAccessTarget.turnId === permissions.liveTurnId
      ? () => void permissions.select("FULL_ACCESS")
      : undefined,
  );

  $effect(() => {
    if (!pendingFullAccess) fullAccessTarget = undefined;
  });

  const pending = $derived(questions.filter((q) => q.kind === InteractionKind.QUESTION && q.status === "pending"));
  const active = $derived(pending.find((q) => !q.asynchronous) ?? pending[0]);

  // A synchronous set can preempt an asynchronous draft; switching back restores that draft.
  const sessions = new Map<string, QuestionSession>();

  const session = $derived.by(() => {
    if (!active) return undefined;
    let value = sessions.get(active.requestId);

    if (!value) {
      const question = active;
      value = new QuestionSession(question, draftLimits(settings), (id, body) =>
        answerInteraction(id, {
          ...body,
          answerSelection:
            question.asynchronous && !body.cancelled && question.threadId === directory.currentId
              ? directory.modelSelection
              : undefined,
        }),
      );
      sessions.set(active.requestId, value);
    }

    return value;
  });

  $effect(() => {
    const ids = new Set(pending.map((q) => q.requestId));

    for (const [id, value] of sessions) {
      if (ids.has(id)) continue;
      untrack(() => value.dispose());
      sessions.delete(id);
    }
  });

  onDestroy(() => {
    for (const value of sessions.values()) value.dispose();
  });

  const answering = $derived(session && !session.done && !session.messaging);
  const approval = $derived(questions.find((q) => q.kind === InteractionKind.PERMISSION && q.status === "pending"));
  let approvalEditorRequest = $state<string>();
  const approvalEditorOpen = $derived(Boolean(approval && approvalEditorRequest === approval.requestId));

  // Antigravity refuses mid-turn steers while a permission prompt is open; other non-steering harnesses queue too.
  const canSteerDuringApproval = $derived(
    !thread.sandboxProfile &&
      !thread.pendingProviderSelection &&
      thread.provider !== Provider.ANTIGRAVITY &&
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

  // Blocking questions stay expanded; asynchronous answers follow composer compaction.
  const folded = $derived(compact && !editing && active?.asynchronous !== false);
  const hideMessage = $derived(Boolean(answering || (!editing && approval && !approvalEditorOpen)));
  const citations = useQuoteDrafts();

  $effect(() => {
    if (!hideMessage) return;
    const current = session;

    if (
      !current ||
      !answering ||
      disabled ||
      current.busy ||
      current.expired ||
      current.browserHandoff ||
      current.question.secret
    )
      return citations.routeAnswer(thread.id, null);

    return citations.routeAnswer(thread.id, {
      key: current.draft.quoteKey,
      reveal() {
        current.collapsed = false;
        onexpand?.();
      },
    });
  });

  const reports = useReportDraft();
  const followUps = useTurnFollowUps();
  const gateway = useGatewayCapabilities();
  let message = $state<MessageComposer>();

  $effect(() => {
    const scope = gateway?.clientPreferencesScope;
    const threadId = thread.id;
    const workerId = worker?.id;

    if (!scope || !workerId || directory.currentId !== threadId) return;

    function editable() {
      if (directory.currentId !== threadId || worker?.id !== workerId || gateway?.clientPreferencesScope !== scope)
        return;

      if (
        editing ||
        hideMessage ||
        disabled ||
        directory.replySuggestions?.sending ||
        connection?.composerAvailable === false
      )
        return;

      return saved;
    }

    function focus() {
      onexpand?.();
      message?.focusEnd();
    }

    const stopReports = reports?.connect({ scope, threadId, workerId }, editable, focus);

    function emptyDraft() {
      const draft = editable();

      if (
        !draft ||
        draft.locked ||
        draft.retired ||
        draft.reconciling ||
        draft.local.closed ||
        !webDrafts.ready ||
        webDrafts.scope !== scope ||
        draft.local !== webDrafts.local ||
        draft.quoteKey !== threadId ||
        draft.text ||
        draft.mentions.length ||
        draft.files.attached.length ||
        citations.list(threadId).length ||
        permissions.busy
      )
        return;

      return draft;
    }

    const stopFollowUps = followUps?.connectComposer(() => {
      const draft = emptyDraft();

      if (!draft) return;

      return {
        readOnly: permissions.value === "READ_ONLY" || permissions.value === "UNKNOWN",
        draft(text: string) {
          if (emptyDraft() !== draft) return;
          draft.text = text;
          void tick().then(() => {
            if (editable() === draft) focus();
          });
        },
      };
    });

    return () => {
      stopReports?.();
      stopFollowUps?.();
    };
  });

  const forMessage = $derived(composerModelThread(thread));
  const targetProvider = $derived(saved.choices.provider || forMessage.provider);

  const targetProfileId = $derived(
    (saved.choices.provider ? saved.choices.providerProfileId : forMessage.providerProfileId) || "native",
  );

  const usage = $derived(
    worker?.providerInstances.find((instance) => instance.harness === targetProvider && instance.id === targetProfileId)
      ?.usage,
  );

  let now = $state(Date.now());
  const quotaWindows = $derived(usageWarningWindows(usage, now));
  const billingNotice = $derived(usageBillingNotice(usage, now));

  const showUsageWarning = $derived(
    !editing && !hideMessage && (quotaWindows.length > 0 || billingNotice || recoveryQueued),
  );

  let root = $state<HTMLDivElement>();

  onMount(() => {
    const timer = setInterval(() => (now = Date.now()), 60_000);

    return () => clearInterval(timer);
  });

  function keepsCompact(target: EventTarget | null): boolean {
    return target instanceof Element && target.closest("[data-keeps-compact]") !== null;
  }
</script>

{#snippet voiceBar()}
  {#if voice.session && !hideMessage && !editing}<VoiceBar session={voice.session} />{/if}
{/snippet}

{#snippet voiceButton(unavailable: boolean)}
  {#if voice.session}
    <VoiceButton
      mode={codexVoiceMode(worker, thread.providerProfileId)}
      session={voice.session}
      takeStart={() => thread.status === "idle" && newThreadVoice.take(thread.id)}
      disabled={disabled || unavailable || worker?.online === false || permissions.busy}
      reason={voicePermissionProblem(thread, runningTurn, permissions.scope === "message")}
      busy={!canStartThreadVoice(thread)}
      class="pointer-coarse:mr-1.5 pointer-coarse:ml-2.5"
    />
  {/if}
{/snippet}

{#snippet reviewAccess(option: ModelOption, canSteer: boolean)}
  <ComposerAccess
    {worker}
    model={option}
    target={{ thread }}
    mode={permissions.nextTurnMode ?? permissions.value}
    steering={running && canSteer
      ? observedPermission(runningTurn?.permissionMode ?? PermissionMode.UNSPECIFIED)
      : undefined}
    profile={permissions.sandboxProfile}
    shell={saved.text.startsWith("!")}
  />
{/snippet}

{#snippet permissionControl(compact: boolean)}
  <ComposerPermissions
    state={permissions}
    {disabled}
    {compact}
    onmanage={onpermissions}
    onconfirmfullaccess={() => (fullAccessTarget = { threadId: thread.id, turnId: permissions.liveTurnId })}
  />
{/snippet}

<div
  bind:this={root}
  class={["grid min-w-0 grid-cols-1", className]}
  data-composer
  data-pending-decision={Boolean(answering || approval) || undefined}
  data-compact={folded || undefined}
  onfocusin={(event) => {
    if (keepsCompact(event.target)) return;
    onfocuschange?.(true);
    onexpand?.();
  }}
  onfocusout={() => {
    void tick().then(() => {
      const focused = document.activeElement;

      onfocuschange?.(Boolean(root?.contains(focused)) && !keepsCompact(focused));
    });
  }}
>
  {#if voice.session && (hideMessage || editing)}<VoiceBar session={voice.session} standalone class="mb-2" />{/if}
  {#if session && !session.done}
    <QuestionForm {session} {disabled} {note} more={pending.length - 1} compact={folded} {tray} {onexpand} />
  {:else if top || status || showUsageWarning}
    {@render tray(undefined, false)}
  {/if}
  <!-- Keep the message draft mounted while answering. It returns intact when switching modes. -->
  {#if approval && !answering && !editing}
    <div
      data-feed-edge
      class="relative flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-surface p-2 text-sm/5 text-zinc-500 dark:text-zinc-400"
    >
      <p class="mr-auto">Approval needed</p>
      {@render permissionControl(false)}
      <Button
        size="sm"
        variant="ghost"
        aria-expanded={approvalEditorOpen}
        onclick={() => (approvalEditorRequest = approvalEditorOpen ? undefined : approval.requestId)}
        >{!canSteerDuringApproval
          ? approvalEditorOpen
            ? "Hide editor"
            : "Queue a message"
          : approvalEditorOpen
            ? "Hide steer editor"
            : "Steer instead"}</Button
      >
    </div>
  {/if}
  <div class={["conversation-editor relative min-w-0", hideMessage && "hidden"]} inert={hideMessage}>
    <PluginPoint
      target="threads.composerBody"
      model={{ running, compact: folded, disabled }}
      instance={thread.id}
      preserveOriginal
    >
      <MessageComposer
        bind:this={message}
        {thread}
        voice={{ button: voiceButton, bar: voiceBar, session: voice.session }}
        {worker}
        {running}
        {recoveryQueued}
        {editing}
        {onsave}
        {oncancel}
        bind:saved
        runningTurnId={runningTurn?.id}
        {oncancelstart}
        {advisorConsultation}
        {onconsultation}
        permissions={permissionControl}
        {reviewAccess}
        permissionMode={permissions.messageMode}
        permissionDisplayMode={permissions.value}
        savingPermissions={permissions.busy}
        {connection}
        disabled={disabled || hideMessage}
        {note}
        {onsent}
        ongoal={permissions.sandboxProfile ? undefined : ongoal}
        compact={folded || Boolean(approval)}
        {panelsLabel}
        {onexpand}
      />
    </PluginPoint>
  </div>
  {#if permissions.busy}<p class="sr-only" role="status">Changing permissions…</p>{/if}
  {#if permissions.error}
    <p class="justify-self-end text-xs/4 text-rose-700 dark:text-rose-300" role="alert">{permissions.error}</p>
  {/if}
  <!-- The editor is hidden and the tray can unmount while this dialog is open. -->
  <FullAccessConfirm
    provider={permissions.provider}
    bind:pending={() => pendingFullAccess, () => (fullAccessTarget = undefined)}
  />
</div>

{#snippet tray(question: Snippet | undefined, editor: boolean)}
  <div class={["px-2 pt-px sm:px-3", !answering && "-mb-4"]} data-feed-edge data-composer-tray>
    <ComposerTop decision={Boolean(answering)} class={[answering && "t-question-tray", editor && "rounded-b-none"]}>
      {#if !answering}{@render top?.()}{/if}
      {@render status?.()}
      {#if showUsageWarning}
        <ComposerUsageWarning
          windows={quotaWindows}
          billing={billingNotice}
          {recoveryQueued}
          {now}
          href={`/settings/providers?instance=${Provider[targetProvider]}:${encodeURIComponent(targetProfileId)}&worker=${encodeURIComponent(thread.workerId)}`}
        />
      {/if}
      {@render question?.()}
    </ComposerTop>
  </div>
{/snippet}

<style>
  /* The tray slides under the composer's top edge. The composer's empty Drafts reserve would leave a gap
     between them, so it folds; a tray already sits above, so arriving drafts move the tray, not the composer. */
  [data-composer]:has(> [data-composer-tray]) :global([data-drafts-slot]:not(:has([data-drafts-tab]))) {
    height: 0;
  }
  /* With the Drafts tab showing, the tray stands on its own above it instead of overlapping it. */
  [data-composer]:has(:global([data-drafts-tab])) > [data-composer-tray] {
    margin-bottom: calc(var(--spacing) * 1);
  }
  [data-composer]:has(:global([data-drafts-tab])) > [data-composer-tray] > :global([data-composer-panels]) {
    padding-bottom: 0;
    border-radius: var(--radius-2xl);
  }
</style>
