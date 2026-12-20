<script lang="ts">
  import type { VoiceMode } from "#lib/features/voice/realtime-voice.ts";
  import type { ClassValue } from "svelte/elements";
  import { create } from "@bufbuild/protobuf";
  import { MentionKind, ui, type Mention } from "@canopy/contracts";
  import { fuzzyRank } from "@canopy/domain";
  import { splitId } from "@canopy/domain/computers";
  import { connectorLabel } from "#lib/features/connectors/api.ts";
  import { useConnectorAccounts } from "#lib/features/connectors/accounts.svelte.ts";
  import ConnectorIcon from "#lib/features/connectors/ConnectorIcon.svelte";
  import { trimValue, type EditorControls } from "#lib/features/mentions/editor.ts";
  import { kindLook, safeIcon } from "#lib/features/mentions/kinds.ts";
  import { botList } from "../bot-list.svelte.ts";
  import { BotMentionSources } from "../mention-sources.svelte.ts";
  import { iconSwap } from "#lib/shared/ui/motion.ts";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import BotAvatar from "./BotAvatar.svelte";
  import { toWire, useQuoteDrafts } from "#lib/features/quotes/quote-drafts.svelte.ts";
  import VoiceBar from "#lib/features/voice/VoiceBar.svelte";
  import VoiceButton from "#lib/features/voice/VoiceButton.svelte";
  import { useVoiceSession } from "#lib/features/voice/voice-session.svelte.ts";
  import BotMessageComposer from "./BotMessageComposer.svelte";
  import RoundButton from "./RoundButton.svelte";
  import type { AttachmentDraft } from "#lib/features/attachments/draft.svelte.ts";
  import BotImageIntake from "./BotImageIntake.svelte";
  import { registerUnsentWork } from "#lib/features/workers/unsent-work.ts";
  import PluginPoint from "#lib/features/plugins/host/PluginPoint.svelte";

  /**
   * Message box of a bot chat with controls to attach files and send. Stop has its own slot during a reply
   * so the editor and send button stay in place. Shared MentionEditor and QuoteTray own
   * rich text, atomic bot chips and removable quote drafts. Enter sends and Shift+Enter adds a line; on touch
   * keyboards Enter adds a line and the button sends. The shared intake uploads pasted, dropped or picked images.
   * `disabled` (with `disabledReason` as the placeholder) turns the box off.
   * `focus()` returns to the text after adding a reply quote without changing the draft.
   */
  let {
    value = $bindable(""),
    mentions = $bindable([]),
    botId,
    voiceMode,
    quoteKey,
    placeholder = "Message",
    disabled = false,
    disabledReason,
    sending = false,
    submitting = false,
    running = false,
    stopping = false,
    onstop,
    onsend,
    onattach,
    files,
    durable = false,
    class: className,
  }: {
    value?: string;
    mentions?: Mention[];
    botId: string;
    voiceMode?: VoiceMode | undefined;
    quoteKey: string;
    placeholder?: string;
    disabled?: boolean;
    disabledReason?: string | undefined;
    sending?: boolean;
    /** This draft is on the timeline. Other requests can also make the send button busy. */
    submitting?: boolean;
    running?: boolean;
    stopping?: boolean;
    onstop?: (() => void) | undefined;
    onsend: (text: string, mentions: Mention[], quotes: ui.Quote[]) => void;
    onattach?: (() => void) | undefined;
    files?: AttachmentDraft | undefined;
    durable?: boolean;
    class?: ClassValue;
  } = $props();

  const voice = useVoiceSession("bot", () => (voiceMode ? botId : undefined));
  let box = $state<HTMLDivElement>();
  let editor = $state<EditorControls>();
  let intake = $state<ReturnType<typeof BotImageIntake>>();
  const connectorCatalog = useConnectorAccounts(() => (splitId(botId).node ? undefined : { botId }));

  const sources = new BotMentionSources(
    () => botList.list,
    () => botId,
    [
      {
        search: (query) =>
          fuzzyRank(
            query,
            connectorCatalog.accounts.filter((a) => a.status === "connected"),
            (a) => [connectorLabel(a, connectorCatalog.types)],
            40,
          ).map(({ item, match }) => ({
            key: `connector:${item.id}`,
            data: {
              kind: MentionKind.CONNECTOR,
              name: item.id,
              label: connectorLabel(item, connectorCatalog.types),
              source: item.connectorType,
              path: "",
              isDir: false,
            },
            title: connectorLabel(item, connectorCatalog.types),
            detail: "Use this connector account",
            group: "Connectors",
            indices: match.indices,
          })),
      },
    ],
  );

  const quoteDrafts = useQuoteDrafts();
  const quotes = $derived(quoteDrafts.list(quoteKey));

  $effect(() => {
    if (submitting) return quoteDrafts.routeAnswer(quoteKey, null);
  });

  $effect(() => registerUnsentWork(() => !!value.length || !!files?.attached.length || !!quotes.length || sending));

  const ready = $derived(
    !disabled && !sending && !files?.blocker && (value.trim().length > 0 || quotes.length > 0 || files?.ready),
  );

  export function focus() {
    editor?.focus();
  }

  function send() {
    if (!ready) return;
    const trimmed = trimValue({ text: value, mentions, quotes });
    onsend(
      trimmed.text,
      trimmed.mentions,
      (trimmed.quotes ?? []).map((quote) => create(ui.QuoteSchema, toWire(quote))),
    );

    if (!durable) {
      for (const quote of quotes) quoteDrafts.remove(quoteKey, quote.id);
      value = "";
      mentions = [];
    }
  }
</script>

<!-- Keep the actual draft and its attachment keys until confirmation. A failed request reveals it unchanged. -->
<BotMessageComposer
  bind:root={box}
  keepEditorFocus
  bind:value={
    () => (submitting ? "" : value),
    (text) => {
      if (!submitting) value = text;
    }
  }
  bind:mentions={
    () => (submitting ? [] : mentions),
    (items) => {
      if (!submitting) mentions = items;
    }
  }
  bind:editor
  quoteKey={submitting ? undefined : quoteKey}
  disabled={disabled || sending}
  onpaste={(event) => intake?.paste(event)}
  acceptChip={(m) =>
    m.kind !== MentionKind.ISSUE && (m.kind !== MentionKind.ATTACHMENT || Boolean(files?.file(m.name)))}
  {sources}
  placeholder={disabled && disabledReason ? disabledReason : placeholder}
  class={[disabled && "opacity-70", voice.session && voice.session.state !== "idle" && "relative isolate", className]}
  expanded={!!voice.session?.showBar}
  status={files?.notice ?? files?.blocker}
  plus={{
    label: "Attach files",
    tooltip: files || onattach ? "Attach files" : "Attachments are coming soon",
    unavailable: disabled || sending || (!files && !onattach),
    onclick: files ? () => intake?.pick() : onattach,
  }}
  send={{ label: "Send", unavailable: !ready, busy: sending, onclick: send }}
  onkeydown={(event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && !matchMedia("(pointer: coarse)").matches) {
      event.preventDefault();
      send();
    }
  }}
>
  {#snippet top()}
    {#if voice.session}<VoiceBar session={voice.session} class="-mx-1.5 -mt-1.5 mb-1.5" />{/if}
    <PluginPoint target="bots.composerBody" model={{ disabled, running, sending }} instance={quoteKey} preserveOriginal>
      {#snippet children()}{/snippet}
    </PluginPoint>
  {/snippet}
  {#snippet optionIcon(option)}
    {#if option.data.kind === MentionKind.BOT}
      <BotAvatar participant={sources.participant(option.data.name, option.title)} size="xs" />
    {:else if option.data.kind === MentionKind.CONNECTOR}
      <ConnectorIcon type={option.data.source} />
    {:else if safeIcon(option.data.icon)}
      <img src={safeIcon(option.data.icon)} alt="" class="size-4 rounded-sm object-contain" />
    {:else}
      <Icon name={kindLook(option.data).icon} />
    {/if}
  {/snippet}
  {#snippet beforeSend()}
    <div class="grid h-9 min-w-9 place-items-center sm:h-8 sm:min-w-8">
      {#if voice.session && voiceMode}
        <VoiceButton
          mode={voiceMode}
          session={voice.session}
          disabled={disabled || sending || running}
          class={["col-start-1 row-start-1", running && "invisible"]}
        />
      {/if}
      {#if running}
        <div class="col-start-1 row-start-1" in:iconSwap>
          <RoundButton
            icon="stop"
            label="Stop reply"
            variant="secondary"
            unavailable={!onstop}
            busy={stopping}
            onclick={onstop}
          />
        </div>
      {/if}
    </div>
  {/snippet}
</BotMessageComposer>
{#if files}<BotImageIntake
    bind:this={intake}
    draft={files}
    {editor}
    root={box}
    disabled={disabled || sending}
    {value}
    {mentions}
  />{/if}
