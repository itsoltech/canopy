<script lang="ts">
  import "./layout.css";
  import { page } from "$app/state";
  import { goto, beforeNavigate } from "$app/navigation";
  import { startClientDiagnostics, navigationStarted } from "#lib/features/diagnostics/client.ts";
  import { isDesktopRoute, type DesktopWindowControl } from "@canopy/ui/desktop";
  import { onMount, untrack } from "svelte";
  import { applyDesktopFocusIndicators } from "#lib/features/desktop/focus-indicators.svelte.ts";
  import { applyMotionPreferences } from "#lib/features/settings/apply-motion.ts";
  import { applyDeviceAppearance } from "#lib/features/settings/device-appearance.ts";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import BrowserControlDialog from "#lib/features/preview/BrowserControlDialog.svelte";
  import { browserControl } from "#lib/features/preview/browser-control.svelte.ts";
  import FloatingConversation from "#lib/features/desktop/FloatingConversation.svelte";
  import ConversationBar from "#lib/features/desktop/ConversationBar.svelte";
  import AppShell from "#lib/features/navigation/AppShell.svelte";
  import {
    GatewayCapabilities,
    provideGatewayCapabilities,
  } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import GatewayCompatibility from "#lib/features/desktop/GatewayCompatibility.svelte";
  import ServerMigrationNotice from "#lib/features/desktop/ServerMigrationNotice.svelte";
  import GatewayUnavailable from "#lib/shared/ui/GatewayUnavailable.svelte";
  import MigrationRecoveryLink from "#lib/features/desktop/migration/MigrationRecoveryLink.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import { migrationRequired, requireMigrationReview } from "#lib/shared/server-sqlite-migration.ts";
  import QuitGuardOverlay from "#lib/features/desktop/QuitGuardOverlay.svelte";
  import WindowControls from "#lib/features/desktop/WindowControls.svelte";
  import { applyWindowState } from "#lib/features/desktop/window-chrome.ts";
  import { holdFileDrops } from "#lib/features/attachments/file-intake.svelte.ts";
  import { applyAppearance, applyDesktopAppearance } from "#lib/features/settings/appearance.ts";
  import { appearanceState } from "#lib/features/settings/appearance-state.svelte.ts";
  import type { LayoutProps } from "./$types";
  import { providePageTitle } from "#lib/page-title.svelte.ts";
  import { settingsOverlay } from "#lib/features/settings/settings-overlay.svelte.ts";
  import { movedSettingsHref } from "#lib/features/settings/settings-route.ts";

  let { children }: LayoutProps = $props();
  const pageTitle = providePageTitle();
  const capabilities = provideGatewayCapabilities(new GatewayCapabilities());
  let lastSettings = "/settings";
  const desktopStandalone = $derived(page.url.pathname === "/desktop" || page.url.pathname === "/desktop/migration");
  const previewWindow = $derived(page.route.id === "/threads/[threadId]/preview");

  const management = $derived(desktopStandalone && Boolean(window.canopyDesktop));

  const allowed = $derived(
    management || (capabilities.verified && !capabilities.migration && (!previewWindow || !capabilities.incompatible)),
  );

  $effect(() => (!management ? capabilities.connect() : undefined));

  $effect(() => {
    if (page.status === 409 && page.error?.message === migrationRequired) untrack(requireMigrationReview);
  });

  /** Windows and Linux: the window has no native buttons, the app draws them. */
  let windowControl = $state<(control: DesktopWindowControl) => Promise<void>>();

  $effect(() => {
    const url = page.shallow?.url ?? page.url;
    const path = url.pathname;

    // A former Settings page now opens its own view: the desktop's Settings command skips it.
    if (path.startsWith("/settings") && isDesktopRoute(path) && !movedSettingsHref(url)) lastSettings = path;
  });

  // A file dropped outside a drop target never replaces the app (browser tab or desktop window).
  onMount(holdFileDrops);

  onMount(startClientDiagnostics);

  onMount(() => appearanceState.connect());

  $effect(() => applyDeviceAppearance(devicePreferences));

  $effect(applyMotionPreferences);

  const setKeyboardNavigation = applyDesktopFocusIndicators(() => devicePreferences.values.focusIndicators);

  $effect(() => {
    if (appearanceState.connected) applyAppearance(appearanceState.values, appearanceState.preview);
  });

  $effect(() => {
    if (appearanceState.connected) applyDesktopAppearance(appearanceState.values);
  });

  beforeNavigate(navigationStarted);

  beforeNavigate(() => {
    browserControl.current = undefined;
  });

  $effect(() => {
    void capabilities.clientPreferencesScope;

    return () => {
      browserControl.current = undefined;
      browserControl.acquired.clear();
    };
  });

  onMount(() => {
    const bridge = window.canopyDesktop;

    if (!bridge?.onOpenRoute) return;

    const unsubscribe = bridge.onOpenRoute((path, keyboard) => {
      if (!allowed || desktopStandalone || !isDesktopRoute(path)) return;

      if (keyboard !== undefined) setKeyboardNavigation(keyboard);
      void goto(path === "/settings" ? lastSettings : path);
    });

    return unsubscribe;
  });

  $effect(() => {
    if (allowed && !desktopStandalone) void window.canopyDesktop?.readyForRoutes?.();
  });

  onMount(() => {
    document.getElementById("canopy-boot")?.remove();
    const bridge = window.canopyDesktop;

    if (!bridge) return;
    document.documentElement.dataset["canopyPlatform"] = bridge.platform;

    if ((bridge.platform === "win32" || bridge.platform === "linux") && bridge.windowControl)
      windowControl = bridge.windowControl;

    // Feature detection also supports a remote web build running in an older desktop shell.
    if (!bridge.windowState || !bridge.onWindowState) return;
    let received = false;

    const unsubscribe = bridge.onWindowState((state) => {
      received = true;
      applyWindowState(state);
    });

    void bridge
      .windowState()
      .then((state) => {
        if (!received) applyWindowState(state);
      })
      .catch(() => {
        /* Shell is closing. */
      });

    return unsubscribe;
  });
</script>

<svelte:head
  ><title
    >{allowed
      ? (settingsOverlay.title ?? pageTitle())
      : capabilities.migration
        ? "Server database migration · Canopy"
        : "Canopy"}</title
  ></svelte:head
>

{#if !allowed}
  <div class="flex h-dvh flex-col bg-canvas text-ink">
    {#if window.canopyConversation}
      <ConversationBar title="Canopy" controls={{ openInMain: window.canopyConversation.openInMain }} />
    {:else}
      <div class="hidden h-12 shrink-0 desktop:block" data-window-drag></div>
    {/if}
    {#if capabilities.state === "pairing"}
      <GatewayCompatibility message={capabilities.message} appUpdates={false} />
    {:else if capabilities.migration}
      {#key capabilities.migration.installationId}<ServerMigrationNotice
          migration={capabilities.migration}
          refresh={() => capabilities.reload(true)}
        />{/key}
    {:else if capabilities.incompatible}
      <GatewayCompatibility message={capabilities.message} />
    {:else if capabilities.state === "unavailable"}
      <GatewayUnavailable retry={() => capabilities.reload(true)}>
        {#snippet actions()}
          {#if window.canopyDesktop}<Button onclick={() => window.canopyDesktop?.openSettings()}
              >Open desktop settings</Button
            >{/if}
          <MigrationRecoveryLink />
        {/snippet}
      </GatewayUnavailable>
    {:else}
      <div class="m-auto flex items-center gap-2 text-sm text-muted" role="status">
        <Spinner />Connecting to the gateway…
      </div>
    {/if}
  </div>
{:else if desktopStandalone || previewWindow}
  {@render children()}
{:else if window.canopyConversation}
  <FloatingConversation controls={window.canopyConversation} title={pageTitle(true)}
    >{@render children()}</FloatingConversation
  >
{:else}
  <AppShell>{@render children()}</AppShell>
{/if}
{#if windowControl}<WindowControls control={windowControl} />{/if}
{#if allowed && browserControl.current}
  {#key browserControl.current}
    <BrowserControlDialog request={browserControl.current} />
  {/key}
{/if}
<QuitGuardOverlay />
