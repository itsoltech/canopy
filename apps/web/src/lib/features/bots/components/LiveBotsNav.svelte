<script lang="ts">
  import { page } from "$app/state";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { botList } from "../bot-list.svelte.ts";
  import { botConversation, botParticipant } from "../live.ts";
  import BotsNav from "./BotsNav.svelte";
  import BotsSectionEmpty from "./BotsSectionEmpty.svelte";
  import { openBotDeletion, openBotSettings } from "../settings/open.ts";
  import { archiveBot, reportLifecycleError } from "../settings/lifecycle.ts";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import type { ConversationView } from "@canopy/domain/bot-chat";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { sidebarRoomRead, followSidebarRooms, roomConversation } from "#lib/features/bot-rooms/sidebar.ts";
  import { roomHref } from "#lib/features/bot-rooms/api.ts";
  import ArchiveGroupDialog from "#lib/features/bot-rooms/ArchiveGroupDialog.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { queries } from "#lib/shared/queries.svelte.ts";

  /** The Bots section of the sidebar with your real bots (pinned first), or the way to create the first one. */
  let { query = "" }: { query?: string } = $props();
  const settings = useSettings();
  const capabilities = useGatewayCapabilities();
  const showDelegatedThreads = $derived(settings.moduleEnabled("threads"));
  let archiveGroupDialog = $state<ArchiveGroupDialog>();

  const overview = useOverview();
  const currentHref = $derived(page.params.roomId ? roomHref(page.params.roomId) : `/bots/${page.params.botId ?? ""}`);

  const roomRead = $derived(
    capabilities?.verified && capabilities.methods?.includes("ListBotRooms") && capabilities.supports("/bots/rooms")
      ? sidebarRoomRead(
          capabilities.clientPreferencesScope,
          capabilities.independentBotGroups ? [] : overview.ownProjects,
        )
      : undefined,
  );

  $effect(() => roomRead && followSidebarRooms(roomRead.key));

  const participants = $derived(new Map(botList.list.map((bot) => [bot.id, botParticipant(bot)])));
  const rooms = $derived(roomRead?.snapshot);

  const direct = $derived(
    botList.list
      .filter((b) => !b.archived)
      .map((b) =>
        botConversation(
          b,
          settings.sidebar.pinnedBotIds,
          botList.executing(b.id),
          showDelegatedThreads ? (botList.delegatedThreads(b)?.working ?? null) : undefined,
        ),
      ),
  );

  const groups = $derived((rooms?.data ?? []).map((room) => roomConversation(room, participants)));

  const conversations = $derived([...direct, ...groups.filter((group) => !group.archived)]);

  const archived = $derived([
    ...botList.list.filter((b) => b.archived).map((b) => botConversation(b)),
    ...groups.filter((group) => group.archived),
  ]);

  const hrefOf = (c: ConversationView) => (c.kind === "group" ? roomHref(c.id) : `/bots/${c.id}`);

  async function archive(c: ConversationView) {
    const bot = botList.list.find((b) => b.id === c.id);

    if (!bot) return;

    try {
      await archiveBot(bot, !bot.archived);

      if (!bot.archived) await settings.pinBot(bot.id, false);
    } catch (cause) {
      reportLifecycleError(cause);
    }
  }

  function archiveGroup(conversation: ConversationView) {
    const room = rooms?.data?.find((item) => item.id === conversation.id);

    return (room && archiveGroupDialog?.confirm(room)) ?? false;
  }

  const move = (c: ConversationView) => window.dispatchEvent(new CustomEvent("move-bot", { detail: c.id }));

  function remove(c: ConversationView) {
    const bot = botList.list.find((b) => b.id === c.id);

    if (bot) openBotDeletion(bot);
  }

  $effect(() => botList.use());
</script>

{#if botList.error}<p role="alert" class="sidebar-row-padding py-2 text-sm/6 text-rose-600 dark:text-rose-400">
    {botList.error}
  </p>{/if}
{#if rooms?.error}
  <p role="alert" class="sidebar-row-padding py-2 text-sm/6 text-muted">
    Couldn’t load groups.
    <button class="rounded-sm underline focus-ring" onclick={() => roomRead && queries.invalidate(roomRead.key)}
      >Retry</button
    >
  </p>
{/if}
{#if conversations.length}
  <BotsNav
    {conversations}
    {query}
    {currentHref}
    {hrefOf}
    groupHandlers={{ onArchive: capabilities?.methods?.includes("ControlBotRoom") ? archiveGroup : undefined }}
    onEdit={(c) => openBotSettings(c.id)}
    onArchive={archive}
    onDelete={remove}
    onMove={capabilities?.linkedComputers ? move : undefined}
    onTogglePin={(c) => {
      void settings.pinBot(c.id, !c.pinned);
    }}
  />
{:else if botList.loaded && !botList.error && (!roomRead || rooms?.loaded) && !rooms?.error}<BotsSectionEmpty
    {query}
  />{/if}
{#if archived.length}
  <details
    class="group pt-4"
    open={devicePreferences.view.archivedBotsExpanded}
    ontoggle={(event) => {
      if (event.currentTarget.open !== devicePreferences.view.archivedBotsExpanded)
        devicePreferences.setView({ archivedBotsExpanded: event.currentTarget.open });
    }}
  >
    <summary
      class="sidebar-row-padding flex cursor-pointer list-none items-center gap-2 rounded-lg py-2 text-sm text-zinc-500 focus-ring dark:text-zinc-400"
      ><Icon name="chevron-right" class="group-open:rotate-90" />Archived chats · {archived.length}</summary
    >
    <BotsNav
      conversations={archived}
      {query}
      {currentHref}
      {hrefOf}
      groupHandlers={{}}
      onEdit={(c) => openBotSettings(c.id)}
      onArchive={archive}
      onMove={capabilities?.linkedComputers ? move : undefined}
      onDelete={remove}
    />
  </details>
{/if}
<ArchiveGroupDialog bind:this={archiveGroupDialog} />
