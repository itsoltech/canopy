<script lang="ts">
  import type { Snippet } from "svelte";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { sidebarQueries } from "#lib/features/navigation/sidebar-search.svelte.ts";
  import SidebarSearch from "#lib/features/navigation/SidebarSearch.svelte";
  import PluginPoint from "#lib/features/plugins/host/PluginPoint.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import LiveBotsNav from "./LiveBotsNav.svelte";

  /** The Bots view's sidebar: search, the action that starts a chat or group, and the bots with their chats. */
  let { header }: { header: Snippet } = $props();

  const capabilities = useGatewayCapabilities();
</script>

<div class="relative isolate shrink-0">
  {@render header()}
  <div class="sidebar-foreground sidebar-inset flex items-center pb-2">
    <SidebarSearch
      label="Search chats"
      bind:value={sidebarQueries.bots}
      class="@min-[16rem]:pe-(--sidebar-row-padding)"
    />
    {#if capabilities?.verified && capabilities.independentBotGroups && capabilities.methods?.includes("CreateBotRoom")}
      <DropdownMenu label="New chat" placement="bottom-end">
        {#snippet trigger(props)}
          <Button {...props} variant="ghost" icon="plus" class="h-9 shrink-0 sm:h-8 @max-[16rem]:[&_svg]:hidden"
            >New chat</Button
          >
        {/snippet}
        <MenuItem href="/bots?create=1" icon="chat-bubble-left">Create bot</MenuItem>
        <MenuItem href="/bots?create=room" icon="user-group">Create group</MenuItem>
      </DropdownMenu>
    {:else}
      <ButtonLink href="/bots?create=1" variant="ghost" icon="plus" class="h-9 sm:h-8 @max-[16rem]:[&_svg]:hidden"
        >Create bot</ButtonLink
      >
    {/if}
  </div>
</div>

<nav class="sidebar-foreground sidebar-list min-h-0 flex-1 scroll-stable overflow-y-auto pb-3" aria-label="Bots">
  <PluginPoint target="navigation.sidebar" model={{ section: "bots" }}>
    <LiveBotsNav query={sidebarQueries.bots} />
  </PluginPoint>
</nav>
