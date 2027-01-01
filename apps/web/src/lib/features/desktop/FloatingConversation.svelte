<script lang="ts">
  import { beforeNavigate } from "$app/navigation";
  import { page } from "$app/state";
  import { untrack, type Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { ModelCatalogState, provideModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
  import { connectClientPreferences, followOverview } from "#lib/features/navigation/shell-connections.svelte.ts";
  import { OverviewState, provideOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { SettingsState, provideSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { applyViewGeometry } from "#lib/features/settings/appearance.ts";
  import { ThreadActions, provideThreadActions } from "#lib/features/threads/thread-actions.svelte.ts";
  import ThreadActionDialogs from "#lib/features/threads/components/ThreadActionDialogs.svelte";
  import GatewayUnavailable from "#lib/shared/ui/GatewayUnavailable.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import Toaster from "#lib/shared/ui/Toaster.svelte";
  import { toast } from "#lib/shared/ui/toast.svelte.ts";
  import { useGatewayCapabilities } from "./gateway-capabilities.svelte.ts";
  import ConversationBar from "./ConversationBar.svelte";
  import { provideConversationStop } from "./conversation-stop.svelte.ts";
  import GatewayCompatibility from "./GatewayCompatibility.svelte";

  let {
    children,
    controls,
    title,
    class: className,
  }: {
    children: Snippet;
    controls: NonNullable<Window["canopyConversation"]>;
    title: string;
    class?: ClassValue;
  } = $props();

  // Share the live chat and composer with the main window, without its navigation, plugins or notifications.
  // SAFETY: the root layout provides gateway capabilities before mounting either shell.
  const capabilities = useGatewayCapabilities()!;
  const overview = provideOverview(new OverviewState(undefined));
  const settings = provideSettings(new SettingsState());
  const models = provideModelCatalog(new ModelCatalogState(undefined));
  const actions = provideConversationStop();

  provideThreadActions(new ThreadActions(overview, settings, () => page.params.threadId));

  connectClientPreferences(capabilities, settings);

  followOverview({ overview, settings, models, capabilities, botsEnabled: () => Boolean(page.params.botId) });

  let passive = $state(false);

  $effect(() => applyViewGeometry(devicePreferences.view));

  $effect(() => {
    const id = page.params.threadId ?? "";
    untrack(() => overview.select(id, id));

    return untrack(() => overview.connect());
  });

  $effect(() => {
    if (overview.resyncs) void models.reload().catch(() => {});
  });

  // Electron pins document navigations. SvelteKit links can change the route without loading a document.
  beforeNavigate(({ to, cancel }) => {
    if (!to || (to.url.origin === page.url.origin && to.url.pathname === page.url.pathname && !to.url.search)) return;
    cancel();
    toast("Open the main window to follow this link.", {
      action: { label: "Open in main window", run: controls.openInMain },
    });
  });
</script>

<div
  class={["isolate flex h-dvh flex-col overflow-hidden bg-surface text-ink ring-1 ring-divider ring-inset", className]}
>
  <ConversationBar {title} {controls} stop={actions.stop} bind:passive />
  <!-- CSS inertness keeps the live clocks running. Hidden timelines use the inert attribute to pause them. -->
  <main class="min-h-0 flex-1" class:passive>
    {#if capabilities.incompatible || !capabilities.supports(page.url.pathname)}
      <GatewayCompatibility
        message={capabilities.message || capabilities.unavailableMessage(page.url.pathname)}
        desktopActions={false}
      />
    {:else if !overview.resyncs && overview.connection === "unavailable"}
      <GatewayUnavailable retry={() => location.reload()} />
    {:else if !settings.loaded && !page.error}
      <div class="grid h-full place-items-center"><Spinner class="text-muted" /></div>
    {:else}
      {@render children()}
      <ThreadActionDialogs />
    {/if}
  </main>
  <Toaster />
</div>

<style>
  .passive {
    interactivity: inert;
  }
  /* Keep the draft and Stop handler mounted. Don't offer a button that would click the app beneath it. */
  .passive :global(.conversation-editor) {
    display: none;
  }
  .passive :global([data-composer-tray]) {
    margin-bottom: 0;
  }
</style>
