<script lang="ts">
  import FloatConversation from "#lib/features/desktop/FloatConversation.svelte";
  import type { bots } from "@canopy/contracts";
  import { botSummaryCopy, learnFromConversation } from "@canopy/domain/bot-chat";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { openBotDeletion, openBotSettings } from "#lib/features/bots/settings/open.ts";
  import { archiveBot, reportLifecycleError } from "#lib/features/bots/settings/lifecycle.ts";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import VaultDialog from "../vault/VaultDialog.svelte";
  import { localBot } from "../vault/vault.ts";

  /** A bot conversation's header actions: its details panel toggle and the bot's menu. */
  let {
    bot,
    pinned,
    canAct,
    readOnly,
    hasMessages,
    learnDisabled,
    detailsExpanded,
    ondetails,
    onlearn,
    onsummary,
  }: {
    bot: bots.Bot;
    pinned: boolean;
    canAct: boolean;
    /** The bot's home is away: it cannot be changed from here. */
    readOnly: boolean;
    hasMessages: boolean;
    learnDisabled: boolean;
    detailsExpanded: boolean;
    /** The toggle that opened the details panel gets the focus back when it closes. */
    ondetails: (toggle: HTMLButtonElement) => void;
    onlearn: () => void;
    onsummary: () => void;
  } = $props();

  const settings = useSettings();
  const capabilities = useGatewayCapabilities();
  let vaultBot = $state("");

  const canOpenVault = $derived(
    !bot.archived &&
      !readOnly &&
      localBot(bot.id, bot.nodeId) &&
      capabilities?.supportsMethod("GetPersonalVault") !== false &&
      capabilities?.supportsMethod("UpdatePersonalVault") !== false,
  );
</script>

<IconButton
  icon="information-circle"
  data-guide={readOnly ? "bot-readonly" : "bot-details"}
  label="Bot details"
  aria-expanded={detailsExpanded}
  onclick={(event) => ondetails(event.currentTarget)}
/>
<DropdownMenu label="Bot actions" placement="bottom-end" class="w-max max-w-[calc(100vw-1rem)]">
  {#snippet trigger(props)}<IconButton
      data-guide={hasMessages ? "bot-started" : undefined}
      icon="ellipsis-horizontal"
      label="Bot actions"
      {...props}
    />{/snippet}
  <FloatConversation menu />
  {#if !bot.archived && hasMessages}
    <MenuItem icon="light-bulb" disabled={learnDisabled} onselect={onlearn}>
      {learnFromConversation.label}
    </MenuItem>
    {#if capabilities?.supportsMethod("SummarizeBotConversation") !== false}
      <MenuItem icon="document-text" disabled={!canAct} onselect={onsummary}>
        {botSummaryCopy.action}
      </MenuItem>
    {/if}
  {/if}
  <MenuItem icon="pencil-square" disabled={readOnly} onselect={() => openBotSettings(bot.id)}>Edit bot…</MenuItem>
  {#if canOpenVault}
    <MenuItem icon="lock-closed" disabled={!canAct} onselect={() => (vaultBot = bot.id)}>Manage personal vault</MenuItem
    >
  {/if}
  {#if !bot.archived}<MenuItem
      icon="star"
      onselect={() => {
        void settings.pinBot(bot.id, !pinned);
      }}>{pinned ? "Unpin" : "Pin to top"}</MenuItem
    >{/if}
  <MenuItem
    icon="archive-box"
    disabled={readOnly}
    onselect={() => {
      void archiveBot(bot, !bot.archived)
        .then(() => settings.pinBot(bot.id, false))
        .catch(reportLifecycleError);
    }}>{bot.archived ? "Unarchive bot" : "Archive bot"}</MenuItem
  >
  <MenuItem icon="trash" disabled={readOnly} onselect={() => openBotDeletion(bot)}>Delete bot</MenuItem>
  {#if capabilities?.linkedComputers && !bot.nodeId}<MenuItem
      icon="arrows-right-left"
      onselect={() => window.dispatchEvent(new CustomEvent("move-bot", { detail: bot.id }))}>Move to…</MenuItem
    >{/if}
</DropdownMenu>

{#if canOpenVault && vaultBot === bot.id}
  {#key bot.id}
    <VaultDialog botId={bot.id} onexited={() => (vaultBot = "")} />
  {/key}
{/if}
