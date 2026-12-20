<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import HeaderNavigation from "#lib/features/navigation/HeaderNavigation.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import SyncStatus from "#lib/shared/ui/SyncStatus.svelte";
  import ChatProfileHeader from "./ChatProfileHeader.svelte";
  import { conversationTitle, type ConversationView } from "@canopy/domain/bot-chat";
  import AvatarStack from "./AvatarStack.svelte";
  import BotAvatar from "./BotAvatar.svelte";
  import type { MascotState } from "../behaviour.ts";
  import { openBotSettings } from "../settings/open.ts";
  import { useBotHome } from "../home.svelte.ts";
  import PluginPoint from "#lib/features/plugins/host/PluginPoint.svelte";

  /** The window title strip also holds the navigation and conversation actions. */
  let {
    conversation,
    subtitle,
    onprofile,
    syncing,
    actions,
    state = "idle",
    event,
    compact = false,
    titlebar = true,
    class: className,
  }: {
    conversation: ConversationView;
    subtitle?: string | undefined;
    onprofile?: ((button: HTMLButtonElement) => void) | undefined;
    actions?: Snippet;
    syncing?: boolean;
    state?: MascotState;
    event?: unknown;
    compact?: boolean;
    titlebar?: boolean;
    class?: ClassValue;
  } = $props();

  const descriptionId = $props.id();
  const direct = $derived(conversation.kind === "direct");
  const title = $derived(conversationTitle(conversation));
  const home = useBotHome(() => conversation.nodeId);
  const actionLabel = $derived(onprofile ? `View profile for ${title}` : `Edit ${title}`);

  function openProfile(button: HTMLButtonElement) {
    if (onprofile) onprofile(button);
    else openBotSettings(conversation.id);
  }
</script>

{#snippet model()}
  <PluginPoint
    target="bots.conversationSubtitle"
    model={{ title, kind: conversation.kind, subtitle: subtitle ?? "" }}
    instance={conversation.id}
  >
    {#if subtitle}
      <p class="truncate text-sm/5 text-zinc-500 sm:text-xs/4 dark:text-zinc-400">{subtitle}</p>
    {/if}
  </PluginPoint>
{/snippet}

{#snippet syncStatus()}
  {#if syncing !== undefined}
    <SyncStatus {syncing} delayMs={250} />
  {/if}
{/snippet}

{#if direct}
  <ChatProfileHeader
    {title}
    compact={compact && Boolean(conversation.bots[0])}
    {subtitle}
    {titlebar}
    {actions}
    class={className}
    status={syncStatus}
    onopen={openProfile}
    {actionLabel}
    disabled={!onprofile && Boolean(home.reason)}
    describedby={home.reason ? descriptionId : undefined}
  >
    {#snippet avatar()}
      {#if conversation.bots[0]}<BotAvatar
          participant={conversation.bots[0]}
          {state}
          {event}
          class="pointer-events-auto"
        />{/if}
    {/snippet}
    {@render model()}
  </ChatProfileHeader>
{:else}
  <header
    class={[
      "app-topbar flex h-(--app-bar-height) shrink-0 items-center gap-(--app-bar-gap) px-2 sm:px-(--app-bar-padding)",
      titlebar && "[anchor-name:--toast-header]",
      className,
    ]}
    data-window-titlebar={titlebar || undefined}
  >
    <HeaderNavigation />
    <div class="flex min-w-0 flex-1 items-center gap-2.5 pl-1">
      {#if conversation.kind === "watch" && conversation.bots.length === 2}
        <span
          class="flex shrink-0 -space-x-1.5 [--avatar-ring:var(--color-white)] dark:[--avatar-ring:var(--color-black)]"
        >
          <BotAvatar
            participant={conversation.bots[0]!}
            size="sm"
            {state}
            {event}
            class="rounded-full ring-2 ring-(--avatar-ring)"
          />
          <BotAvatar
            participant={conversation.bots[1]!}
            size="sm"
            {state}
            {event}
            class="rounded-full ring-2 ring-(--avatar-ring)"
          />
        </span>
      {:else}
        <AvatarStack
          participants={conversation.bots}
          {state}
          {event}
          class="[--avatar-ring:var(--color-white)] dark:[--avatar-ring:var(--color-black)]"
        />
      {/if}
      <div class="min-w-0 flex-1">
        <h1
          class="flex min-w-0 items-center gap-1.5 text-base/5 font-semibold text-zinc-950 sm:text-sm/5 dark:text-white"
          aria-describedby={home.reason ? descriptionId : undefined}
        >
          {#if conversation.kind === "watch" && conversation.bots.length === 2}
            <span class="max-w-[45%] shrink-0 truncate">{conversation.bots[0]!.name}</span>
            <Icon name="arrows-right-left" class="shrink-0 fill-zinc-400 dark:fill-zinc-500" label="and" />
            <span class="truncate">{conversation.bots[1]!.name}</span>
          {:else}
            <span class="truncate">{title}</span>
            {#if conversation.kind === "group"}<span
                class="shrink-0 font-normal text-zinc-500 tabular-nums dark:text-zinc-400"
                >{conversation.bots.length + 1}<span class="sr-only"> participants</span></span
              >{/if}
          {/if}
        </h1>
        {@render model()}
      </div>
    </div>
    <div class="flex shrink-0 items-center gap-1">
      {@render syncStatus()}{@render actions?.()}
    </div>
  </header>
{/if}
{#if home.reason}<p id={descriptionId} class="sr-only">Read-only. {home.reason}</p>{/if}
