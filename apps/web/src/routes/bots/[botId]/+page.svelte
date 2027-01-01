<script lang="ts">
  import { usePageTitle } from "#lib/page-title.svelte.ts";
  import { tick } from "svelte";
  import { goto, replaceState } from "$app/navigation";
  import { page } from "$app/state";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import BotApprovalRules from "#lib/features/bots/settings/BotApprovalRules.svelte";
  import { bots, Provider, ui } from "@canopy/contracts";
  import { create } from "@bufbuild/protobuf";
  import { streamingText } from "@canopy/ui/streaming";
  import { modelDisplayName } from "#lib/features/models/catalog.ts";
  import { useModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
  import { instanceKeyOf } from "#lib/features/providers/instances.ts";
  import { botList } from "#lib/features/bots/bot-list.svelte.ts";
  import type { ApprovalPolicy } from "#lib/features/bots/components/ApprovalCard.svelte";
  import RoutineDialog from "#lib/features/bots/components/RoutineDialog.svelte";
  import BotSummaryDialog from "#lib/features/bots/components/BotSummaryDialog.svelte";
  import { directBotPreview } from "#lib/features/bots/bot-previews.svelte.ts";
  import BotChatPreview from "#lib/features/bots/components/BotChatPreview.svelte";
  import BotStatusRow from "#lib/features/bots/components/BotStatusRow.svelte";
  import ChatView from "#lib/features/bots/components/ChatView.svelte";
  import BotDetailsLayout from "#lib/features/bots/details/BotDetailsLayout.svelte";
  import BotDetailsPanel from "#lib/features/bots/details/BotDetailsPanel.svelte";
  import { botConversation, botEntries, botParticipant, botWizardInstances } from "#lib/features/bots/live.ts";
  import {
    BOT_FULL_ACCESS_CONFIRMATION,
    isBotApprovalPolicy,
    learnFromConversation,
    type ChatEntry,
  } from "@canopy/domain/bot-chat";
  import ChangeModelDialog, { type BotModelChoice } from "#lib/features/bots/wizard/ChangeModelDialog.svelte";
  import FullAccessConfirm from "#lib/features/threads/components/FullAccessConfirm.svelte";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { botComposerDraft } from "#lib/features/bots/composer-draft.svelte.ts";
  import { draftLimits } from "#lib/features/attachments/draft.svelte.ts";
  import { requestJson } from "#lib/shared/http.ts";
  import { watchBot } from "#lib/features/bots/watch.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import { openBotSettings } from "#lib/features/bots/settings/open.ts";
  import { archiveBot, reportLifecycleError } from "#lib/features/bots/settings/lifecycle.ts";
  import { decode } from "#lib/shared/wire.ts";
  import type { PageProps } from "./$types";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { codexVoiceMode } from "#lib/features/voice/realtime-voice.ts";
  import { useBotHome } from "#lib/features/bots/home.svelte.ts";
  import MovedBotNotice from "#lib/features/bots/components/MovedBotNotice.svelte";
  import { nodeRef, splitId } from "@canopy/domain/computers";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { rememberOpenedBot } from "#lib/features/bots/last-opened.ts";
  import BotActionsMenu from "#lib/features/bots/components/BotActionsMenu.svelte";
  import { BotChatRequests, expiredAnswer, pendingEntries } from "#lib/features/bots/bot-chat-requests.svelte.ts";
  import GatewayConnectionBanner from "#lib/features/navigation/GatewayConnectionBanner.svelte";

  let { data }: PageProps = $props();
  const settings = useSettings();
  const composerDraft = $derived(botComposerDraft(data.bot.id, draftLimits(settings)));
  const scopeId = $derived(data.bot.id);
  const lifetime = $derived({ botId: scopeId, active: true });
  const capabilities = useGatewayCapabilities();
  const catalogs = useModelCatalog();
  const overview = useOverview();
  const history = watchBot(() => data.bot.id);
  const emptySnapshot = create(bots.BotConversationSchema);

  $effect(() => {
    const scope = capabilities?.clientPreferencesScope;

    if (scope) rememberOpenedBot(scope, data.bot.id);
  });

  let snapshot = $derived.by(() => {
    const current = history.snapshot ?? emptySnapshot;

    if (settings.moduleEnabled("threads")) return current;

    return { ...current, approvals: current.approvals.filter((a) => !a.threadId || a.status !== "pending") };
  });

  let ruleDialog = $state(false);
  let routineDialog = $state<ReturnType<typeof RoutineDialog>>();
  let summaryDialog = $state<ReturnType<typeof BotSummaryDialog>>();

  $effect(() => {
    ruleDialog = page.url.searchParams.has("rule");
  });

  function clearRuleLink() {
    if (ruleDialog || !page.url.searchParams.has("rule")) return;
    const url = new URL(page.url.href);
    url.searchParams.delete("rule");
    replaceState(url, page.state);
  }

  let instances = $state.raw<ui.ProviderInstance[]>([]);
  let changingModel = $state(false);
  let confirmFullAccess = $state<() => void>();
  let detailsOpen = $state(true);
  let detailsLayout = $state<ReturnType<typeof BotDetailsLayout>>();
  let chatView = $state<ReturnType<typeof ChatView>>();
  let detailsToggle: HTMLButtonElement | undefined;
  let revealed: typeof page.url | undefined;

  $effect(() => {
    const url = page.url;
    const id = url.searchParams.get("request");
    const view = chatView;

    if (!id || revealed === url || !view || !history.live || !snapshot.approvals.some((a) => a.id === id)) return;

    revealed = url;
    void tick().then(() => view.reveal(id));
  });

  function closeDetails() {
    detailsLayout?.close();
    detailsToggle?.focus();
  }

  function learn() {
    const { prompt } = learnFromConversation;

    if (!composerDraft.text.endsWith(prompt)) {
      composerDraft.text += composerDraft.text ? `\n\n${prompt}` : prompt;
    }

    void tick().then(() => chatView?.focusComposer());
  }

  let observedBotId: string | undefined;

  const listedBot = $derived(botList.list.find((b) => b.id === data.bot.id));
  const bot = $derived(listedBot ?? snapshot.bot ?? data.bot);
  const home = useBotHome(() => bot.nodeId);
  const canAct = $derived(history.live && !bot.archived && !home.reason);
  const direct = $derived(canAct ? directBotPreview(data.bot.id, snapshot.previewTurns) : undefined);
  let minimizedTurn = $state("");
  const canPreviewThreads = $derived(canAct && settings.moduleEnabled("threads"));
  const previews = $derived(canPreviewThreads ? history.previews : []);
  const hasPreview = $derived(!window.canopyConversation && (previews.length || direct?.turn.desktopApp.trim()));
  const changeWorker = $derived(canAct ? () => openBotSettings(bot.id) : undefined);
  const sidebar = $derived(detailsLayout?.hasSidebar());
  const config = $derived(bot.configuration ?? create(bots.BotConfigurationSchema));
  const conversation = $derived(botConversation(bot, settings.sidebar.pinnedBotIds));
  const directory = $derived(botList.list.filter((b) => b.id !== bot.id).map(botParticipant));
  const yours = $derived(snapshot.messages.filter((m) => m.senderId === "user"));

  const chat = new BotChatRequests(
    () => ({
      view: lifetime,
      directTurnId: direct?.turn.turnId,
      botId: data.bot.id,
      canAct,
      live: history.live,
      snapshot,
      sent: yours.length,
      draft: composerDraft,
    }),
    (id) => {
      snapshot = {
        ...snapshot,
        approvals: snapshot.approvals.map((a) => (a.id === id ? { ...a, status: "expired" } : a)),
      };
    },
  );

  const expiredNotice = $derived(chat.connection === expiredAnswer);
  const failedSend = $derived(chat.pending.some((p) => p.failed));

  const entries = $derived.by<ChatEntry[]>(() => {
    // Let the typing status carry the wait until Markdown has a complete line to show.
    const reply = snapshot.streamingText;
    const visible = reply && !streamingText(reply, true).trim() ? { ...snapshot, streamingText: "" } : snapshot;

    return [
      ...botEntries(visible),
      ...pendingEntries(chat.pending, yours, failedSend ? composerDraft.requestId : undefined),
    ];
  });

  const policy = $derived<ApprovalPolicy>(isBotApprovalPolicy(config.approvalPolicy) ? config.approvalPolicy : "safe");

  const modelInstances = $derived(
    botWizardInstances(
      instances,
      [...catalogs.workers.values()].filter(
        (w) => splitId(w.workerId).node === (bot.nodeId ? nodeRef(bot.nodeId) : undefined),
      ),
    ),
  );

  $effect(() => botList.use());

  function markVisibleRead() {
    const last = snapshot.messages.at(-1)?.seq;

    if (
      !home.reason &&
      history.live &&
      snapshot.bot &&
      last &&
      last > snapshot.bot.lastReadSeq &&
      document.visibilityState === "visible"
    ) {
      void botList.markRead(snapshot.bot.id, last).catch(() => undefined);
    }
  }

  $effect(() => {
    markVisibleRead();
  });

  $effect(() => {
    document.addEventListener("visibilitychange", markVisibleRead);

    return () => document.removeEventListener("visibilitychange", markVisibleRead);
  });

  $effect(() => {
    const id = data.bot.id;

    if (botList.list.some((b) => b.id === id)) observedBotId = id;
    else if (observedBotId === id && botList.loaded && !botList.error) void goto("/bots", { replace: true });
  });

  $effect(() => {
    const view = lifetime;
    chat.reset();

    return () => {
      view.active = false;

      if (observedBotId === view.botId) observedBotId = undefined;
    };
  });

  async function save(configuration: bots.BotConfiguration) {
    await botList.save(bot, configuration);
  }

  async function setPolicy(next: ApprovalPolicy) {
    try {
      await save(create(bots.BotConfigurationSchema, { ...config, approvalPolicy: next }));
    } catch {
      chat.connection = "Could not change when this bot asks";

      return;
    }
  }

  function pickPolicy(next: ApprovalPolicy) {
    if (next === policy) return;

    if (next === "full_access") {
      confirmFullAccess = () => void setPolicy(next);

      return;
    }

    void setPolicy(next);
  }

  async function changeModel(choice: BotModelChoice) {
    const instance = instances.find((i) => instanceKeyOf(i) === choice.providerInstanceId);

    if (!instance) throw new Error("This provider instance is no longer available");
    await save(
      create(bots.BotConfigurationSchema, {
        ...config,
        provider: instance.harness,
        providerInstance: instance.id,
        model: choice.model,
        effort: choice.effort ?? "",
        serviceTier: choice.serviceTier ?? "",
      }),
    );
  }

  async function openChangeModel() {
    try {
      instances = decode(
        ui.ListProviderInstancesResponseSchema,
        await requestJson("GET", `/api/bots/${bot.id}/providers`),
      ).instances;
      changingModel = true;
    } catch {
      chat.connection = "Could not load your provider instances";
    }
  }

  usePageTitle(() => [config.name || "Bot"]);
</script>

<Dialog
  bind:open={ruleDialog}
  onexited={clearRuleLink}
  stickyHeader
  title="Allowed actions"
  description="Remove a rule to stop it from approving future requests."
>
  <BotApprovalRules
    botId={bot.id}
    selectedRule={page.url.searchParams.get("rule") ?? ""}
    disabled={!canAct}
    showHeading={false}
  />
</Dialog>
<div class="flex h-full min-h-0 flex-col">
  {#key data.bot.id}
    <RoutineDialog
      bind:this={routineDialog}
      {bot}
      {snapshot}
      disabled={!canAct || chat.sending || composerDraft.sending}
      onsend={chat.requestRoutine}
    />
    <BotSummaryDialog
      bind:this={summaryDialog}
      botId={bot.id}
      scope={`${bot.ownerUserId}:${bot.id}`}
      disabled={!canAct}
    />
    <BotDetailsLayout bind:this={detailsLayout} bind:open={detailsOpen} ownerId={bot.ownerUserId}>
      {#snippet panel(active)}<BotDetailsPanel
          {active}
          oncreate={canAct && !chat.sending && !composerDraft.sending ? () => routineDialog?.show() : undefined}
          {bot}
          delegatedThreads={settings.moduleEnabled("threads")
            ? (botList.delegatedThreads(listedBot) ?? null)
            : undefined}
          routines={snapshot.routines}
          triggers={snapshot.triggers}
          waiting={snapshot.approvals.filter((a) => a.status === "pending")}
          onreveal={(id) => {
            detailsLayout?.closeOverlay();
            void chatView?.reveal(id);
          }}
          reminders={snapshot.reminders}
          status={history.live && !home.reason ? snapshot.statusLine : ""}
          onclose={closeDetails}
        >
          {#snippet preview()}
            {#if sidebar && hasPreview}
              <BotChatPreview {previews} {direct} bind:minimizedTurn class="border-b border-divider py-4" />
            {/if}
          {/snippet}
        </BotDetailsPanel>{/snippet}
      <ChatView
        bind:this={chatView}
        {composerDraft}
        {history}
        {conversation}
        voiceMode={config.provider === Provider.CODEX
          ? codexVoiceMode(overview.worker(config.workerId), config.providerInstance)
          : undefined}
        {entries}
        me={{ id: "me", kind: "user", name: "You" }}
        {directory}
        subtitle={config.model
          ? `${modelDisplayName(config.model)}${config.provider === Provider.CODEX ? " · Codex" : config.provider === Provider.GROK ? " · Grok" : " · Claude"}`
          : undefined}
        sending={chat.sending}
        running={snapshot.working || !!direct}
        stopping={chat.stopping}
        onstop={canAct ? chat.interrupt : undefined}
        answering={chat.answering}
        retrying={chat.retrying}
        {policy}
        composerDisabledReason={home.reason}
        loading={!history.snapshot}
        syncing={!history.live}
        onroutine={home.reason ? undefined : (message) => routineDialog?.show(message)}
        onreact={canAct ? chat.setReaction : undefined}
        onanswer={canAct ? chat.answer : undefined}
        onapprove={canAct ? chat.approve : undefined}
        onpolicy={canAct ? pickPolicy : undefined}
        exchangeHref={(segment) => `/bots/${data.bot.id}/exchanges/${segment.exchangeId}`}
        onsend={chat.send}
        onretry={canAct ? chat.retry : undefined}
        onprofile={(button) => {
          detailsToggle = button;
          void detailsLayout?.show();
        }}
        onchangemodel={canAct ? openChangeModel : undefined}
        onchangeworker={changeWorker}
        class="flex-1"
      >
        {#snippet status(participant)}
          <BotStatusRow
            bot={participant}
            activity={home.reason ? undefined : snapshot.chatActivity}
            {direct}
            turns={canPreviewThreads ? snapshot.previewTurns : []}
            {previews}
            onchangeworker={changeWorker}
          />
        {/snippet}
        {#snippet preview()}
          {#if sidebar === false && !detailsLayout?.isExpanded() && hasPreview}
            <BotChatPreview {previews} {direct} bind:minimizedTurn floating />
          {/if}
        {/snippet}
        {#snippet headerNotice()}<GatewayConnectionBanner />{/snippet}
        {#snippet notice()}
          <MovedBotNotice {bot} class="px-4 py-2 sm:px-6" />
          {#if home.reason}
            <div class="px-4 py-2 sm:px-6">
              <Alert tone="warning" banner title="Read only for now"
                >{home.reason} You can read the synced conversation. Messages, approvals and settings are unavailable; nothing
                is queued.</Alert
              >
            </div>
          {/if}
        {/snippet}
        {#snippet actions()}
          {#if sidebar && !detailsOpen && hasPreview}
            <IconButton
              label="Show app preview"
              icon="window"
              onclick={(event) => {
                detailsToggle = event.currentTarget;
                void detailsLayout?.show();
              }}
            />
          {/if}
          <BotActionsMenu
            {bot}
            pinned={conversation.pinned}
            {canAct}
            readOnly={Boolean(home.reason)}
            hasMessages={snapshot.messages.length > 0}
            learnDisabled={!canAct || !composerDraft.loaded || composerDraft.sending || chat.sending}
            detailsExpanded={detailsLayout?.isExpanded() ?? false}
            ondetails={(toggle) => {
              detailsToggle = toggle;
              detailsLayout?.toggle();
            }}
            onlearn={learn}
            onsummary={() => summaryDialog?.show()}
          />
        {/snippet}
        {#snippet archived()}
          {#if bot.archived}<div
              class="flex flex-wrap items-center justify-center gap-3 rounded-xl bg-zinc-950/3 p-4 text-base/6 sm:text-sm/6 dark:bg-white/4"
            >
              <p class="text-zinc-500 dark:text-zinc-400">{config.name} is archived</p>
              <Button
                onclick={() => {
                  void archiveBot(bot, false).catch(reportLifecycleError);
                }}>Unarchive</Button
              >
            </div>{/if}
        {/snippet}
      </ChatView>
    </BotDetailsLayout>
  {/key}
  {#if chat.connection || failedSend}
    <div
      role={expiredNotice ? "status" : "alert"}
      class={[
        "flex items-center justify-center gap-3 border-t border-zinc-950/5 px-4 py-2 text-sm/5 dark:border-white/5",
        expiredNotice ? "text-zinc-500 dark:text-zinc-400" : "text-rose-600 dark:text-rose-400",
      ]}
    >
      {chat.connection || "Your message was not sent."}
      {#if !bot.archived && failedSend}<Button
          size="sm"
          variant="ghost"
          disabled={!canAct || chat.sending || composerDraft.sending}
          onclick={chat.resend}>Send again</Button
        >{/if}
    </div>
  {/if}
</div>
<ChangeModelDialog
  bind:open={changingModel}
  botName={config.name}
  instances={modelInstances}
  initial={{
    providerInstanceId: instanceKeyOf({ harness: config.provider, id: config.providerInstance }),
    model: config.model,
    effort: config.effort || undefined,
    serviceTier: config.serviceTier || undefined,
  }}
  onsave={changeModel}
/>
<FullAccessConfirm bind:pending={confirmFullAccess} description={BOT_FULL_ACCESS_CONFIRMATION} />
