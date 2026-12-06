<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { useShell } from "#lib/features/navigation/shell.ts";
  import SidebarToggle from "#lib/features/navigation/SidebarToggle.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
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
    titlebar?: boolean;
    class?: ClassValue;
  } = $props();

  const shell = useShell();
  const descriptionId = $props.id();
  const direct = $derived(conversation.kind === "direct");
  const title = $derived(conversationTitle(conversation));
  const home = useBotHome(() => conversation.nodeId);
  const actionLabel = $derived(onprofile ? `View profile for ${title}` : `Edit ${title}`);

  function openProfile(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
    if (onprofile) onprofile(event.currentTarget);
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

{#snippet navigation()}
  <IconButton icon="bars-3" label="Open menu" class="lg:hidden" onclick={() => shell.openMenu()} />
  <SidebarToggle />
{/snippet}

{#snippet syncStatus()}
  {#if syncing !== undefined}
    <span role="status" class="w-16 shrink-0 text-right text-xs text-muted" class:invisible={!syncing}>Syncing…</span>
  {/if}
{/snippet}

<header
  class={[
    "shrink-0",
    direct
      ? "bot-profile-header @container relative isolate pt-[calc(env(safe-area-inset-top,0px)+--spacing(2))] pb-2"
      : "flex h-12 items-center gap-2 px-2 sm:px-4",
    titlebar && "[anchor-name:--toast-header]",
    className,
  ]}
  data-window-drag={(direct && titlebar) || undefined}
  data-window-titlebar={(!direct && titlebar) || undefined}
>
  {#if direct}
    <div
      class="pointer-events-none absolute inset-x-0 top-[env(safe-area-inset-top,0px)] flex h-14 items-center justify-between gap-2 px-2 sm:px-4"
      data-window-titlebar={titlebar || undefined}
    >
      <div class="pointer-events-auto relative z-10 flex items-center">
        {@render navigation()}{@render syncStatus()}
      </div>
      <div class="pointer-events-auto relative z-10 flex items-center gap-1">{@render actions?.()}</div>
    </div>
    <div
      class="profile-identity pointer-events-none relative mx-auto w-fit max-w-[min(24rem,calc(100%-2rem))] min-w-0 text-center"
    >
      <h1
        class="text-base/5 font-semibold text-ink sm:text-sm/5"
        aria-describedby={home.reason ? descriptionId : undefined}
      >
        <button
          type="button"
          class="inline-flex max-w-full flex-col items-center gap-1 rounded-xl focus-ring"
          aria-label={actionLabel}
          disabled={!onprofile && Boolean(home.reason)}
          onclick={openProfile}
        >
          {#if conversation.bots[0]}<BotAvatar
              participant={conversation.bots[0]}
              {state}
              {event}
              class="pointer-events-auto"
            />{/if}
          <span
            class="pointer-events-auto max-w-full truncate rounded-full bg-canvas/85 px-3 py-0.5 ring-1 ring-divider"
            >{title}</span
          >
        </button>
      </h1>
      <div class="pointer-events-auto mx-auto w-fit max-w-full">
        {@render model()}
      </div>
    </div>
  {:else}
    {@render navigation()}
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
  {/if}
  {#if home.reason}<p id={descriptionId} class="sr-only">Read-only. {home.reason}</p>{/if}
</header>

<style>
  /* At a narrow desktop pane, let native window controls and chat actions share a separate row. */
  @container (width < 30rem) {
    :global(html:is([data-canopy-platform="win32"], [data-canopy-platform="linux"]):not([data-window-fullscreen]))
      .profile-identity:not(:global([data-window-side-panel="shown"] *)),
    :global(html[data-canopy-platform="darwin"] [data-sidebar="hidden"]) .profile-identity {
      padding-top: max(3rem, var(--window-titlebar-height));
    }
  }

  .bot-profile-header::before {
    content: "";
    position: absolute;
    inset: 0 0 -0.75rem;
    z-index: -1;
    pointer-events: none;
    background: color-mix(in srgb, var(--color-canvas) 64%, transparent);
    backdrop-filter: blur(14px);
    mask-image: linear-gradient(to bottom, black calc(100% - 1.5rem), transparent);
  }
</style>
