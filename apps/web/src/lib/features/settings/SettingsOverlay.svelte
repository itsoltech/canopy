<script lang="ts">
  import { untrack, type Snippet } from "svelte";
  import { beforeNavigate, goto, invalidate } from "$app/navigation";
  import { page, updated } from "$app/state";
  import { updateState } from "#lib/shared/updates.svelte.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import { settingsOverlay as overlay } from "./settings-overlay.svelte.ts";
  import {
    isSettingsRoute,
    movedSettingsHref,
    overlayKey,
    provideSettingsRoute,
    settingsRedirect,
    type SettingsForm,
    type SettingsRoute,
  } from "./settings-route.ts";
  import SettingsDialog from "./SettingsDialog.svelte";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { useSettings } from "./settings-state.svelte.ts";
  import AlertCompatibility from "#lib/features/desktop/GatewayCompatibility.svelte";

  const settings = useSettings();
  const capabilities = useGatewayCapabilities();

  /**
   * Shows Settings over the app (docs/ui-api.md §4). Any link or `goto` to a page under `/settings`
   * opens it here as an overlay (`settings-overlay.svelte.ts`) instead of navigating: the page
   * underneath stays mounted, untouched. A settings page loaded on its own (`route`: the route's
   * content) shows in the same dialog until it hands over to the overlay.
   */
  let { route, focused }: { route: Snippet; focused: boolean } = $props();

  // A former Settings page now in its own view (`movedSettingsHref`) never shows the dialog: the shell replaces it.
  const routeMode = $derived(
    isSettingsRoute(page.route.id) &&
      !movedSettingsHref(page.url) &&
      (!page.error || Boolean(settingsRedirect(page.url, settings.enabledModules))),
  );

  const shallowUrl = $derived(
    !routeMode && page.shallow?.route && isSettingsRoute(page.shallow.route.id) && !movedSettingsHref(page.shallow.url)
      ? page.shallow.url
      : undefined,
  );

  // Back or Forward onto an overlay entry of a page that left Settings: its view replaces the entry, and the history
  // around it stays (`replaceEntry`). Links to the page open its view (`leave`).
  $effect(() => {
    const moved = page.shallow?.url && movedSettingsHref(page.shallow.url);

    if (moved) untrack(() => overlay.replaceEntry(moved));
  });

  const shallowKey = $derived(shallowUrl && overlayKey(shallowUrl));
  const overlayUrl = $derived(shallowUrl ?? overlay.bridging?.url);
  const key = $derived(!routeMode && overlayUrl ? overlayKey(overlayUrl) : undefined);

  type View = { key?: string | undefined; url: SettingsRoute["url"]; params: Readonly<Record<string, string>> };

  const view = $derived.by((): View | undefined => {
    if (routeMode) return { url: page.url, params: page.params };

    if (!key || !overlayUrl) return undefined;
    const entry = overlay.pages.get(key);

    return { key, url: overlayUrl, params: entry?.status === "loaded" ? entry.params : {} };
  });

  // What the dialog shows: the current view, or the last one while it plays its exit.
  let last = $state.raw<View>();

  $effect(() => {
    if (view) last = view;
  });

  const shown = $derived(view ?? last);
  const open = $derived(Boolean(view));
  let fromSetup = $state<boolean>();

  $effect(() => {
    if (open) fromSetup = untrack(() => focused);
  });

  const redirect = $derived(shown && settingsRedirect(shown.url, settings.enabledModules));
  const entry = $derived(shown?.key ? overlay.pages.get(shown.key) : undefined);

  $effect(() => {
    if (!redirect && key && !overlay.pages.has(key)) untrack(() => void overlay.ensure(key));
  });

  function replaceSection(target: string) {
    return routeMode
      ? goto(target, { replace: true, state: page.state, persistState: true })
      : overlay.open(target, true);
  }

  // Pasting a different fragment on the current URL can bypass SvelteKit navigation.
  function followMovedFragment(event: HashChangeEvent) {
    const url = new URL(event.newURL);

    if (!view || overlay.bridging || url.pathname !== view.url.pathname) return;
    const target = settingsRedirect(url, settings.enabledModules);

    if (target) void replaceSection(target);
  }

  $effect(() => {
    if (!view || overlay.bridging) return;

    if (redirect) {
      const target = redirect;
      untrack(() => void replaceSection(target));
    } else if (routeMode && settings.loaded) {
      const enabled = settings.enabledModules;
      untrack(() => void overlay.handOver(enabled));
    }
  });

  // The form action result of the settings page (`page.form` is the page's, underneath, too).
  let form = $state.raw<SettingsForm>(null);

  $effect(() => {
    const result: SettingsForm = page.form;
    untrack(() => (form = result));
  });

  $effect(() => {
    void key;
    form = null;
  });

  // Data reloaded underneath (a form action's refresh, an invalidation): the settings page's too.
  let seen = page.data;

  $effect(() => {
    const data = page.data;

    if (data === seen) return;
    seen = data;
    untrack(() => shallowKey && void overlay.reload(shallowKey));
  });

  // The overlay is one history entry over the page: closing is going back to it.
  const close = () => {
    if (shallowKey) history.back();
    else if (routeMode) void goto("/", { replace: true });
  };

  provideSettingsRoute({
    get url() {
      return shown?.url ?? page.url;
    },
    get params() {
      return shown?.params ?? page.params;
    },
    get inOverlay() {
      return !routeMode;
    },
    get form() {
      return routeMode ? page.form : form;
    },
    async consumeQuery(name) {
      return shallowKey ? overlay.consumeQuery(name) : false;
    },
    async selectTopic(hash) {
      if (!shown || shown.url.hash === hash) return;
      const url = new URL(shown.url.href);
      url.hash = hash;
      await goto(url, {
        shallow: Boolean(shallowKey),
        replace: true,
        reset: false,
        state: page.state,
        persistState: true,
      });
    },
    close,
    async refresh(dependency) {
      // Keeps `page.state`; also drops the preloaded data, so the reload below fetches anew.
      await invalidate(dependency, true);

      if (shallowKey) await overlay.reload(shallowKey);
    },
  });

  beforeNavigate((navigation) => {
    if (updated.current || updateState.available) return;
    const to = navigation.to;

    if (navigation.shallow || (navigation.type !== "link" && navigation.type !== "goto")) return;
    // Only this app's own pages: a link to another host with a similar path leaves as it is.
    const moved = to?.url.origin === page.url.origin && movedSettingsHref(to.url);

    if (moved) {
      // A link to a former Settings page opens its view, without the dialog in between.
      navigation.cancel();
      void overlay.leave(moved);

      return;
    }

    if (routeMode || !to?.route.id || !isSettingsRoute(to.route.id)) return;
    navigation.cancel();
    const href = settingsRedirect(to.url, settings.enabledModules) ?? to.url.href;
    void overlay.open(href, Boolean(shallowKey));
  });

  $effect(() => {
    if (!key || entry?.status !== "error" || entry.code < 500) return;
    const target = key;

    const timer = setInterval(() => {
      if (!document.hidden && navigator.onLine) void overlay.reload(target);
    }, 3000);

    return () => clearInterval(timer);
  });
</script>

<svelte:window onhashchange={followMovedFragment} />

{#if shown}
  <SettingsDialog
    {open}
    canPreview={Boolean(shallowUrl) && !overlay.bridging}
    focused={fromSetup ?? focused}
    onclose={close}
    onexited={() => {
      if (view) return;
      last = undefined;
      fromSetup = undefined;
    }}
  >
    {#if redirect}
      <!-- Opening the current destination for this settings link. -->
    {:else if capabilities && !capabilities.supports(shown.url.pathname)}
      <AlertCompatibility message={capabilities.unavailableMessage(shown.url.pathname)} desktopActions={false} />
    {:else if !shown.key}
      {@render route()}
    {:else if overlay.bridging && !overlay.bridging.ready && overlayKey(overlay.bridging.url) === shown.key}
      <!-- Handing over: the route's content just left, the same page mounts once the page underneath is in. -->
    {:else if entry?.status === "loaded"}
      <entry.component data={entry.data} {form} />
    {:else if entry?.status === "error"}
      <Alert tone="error" title={entry.code === 404 ? "Not found" : "This page could not be loaded"}>
        {entry.message}
        {#snippet actions()}<Button size="sm" icon="arrow-path" onclick={() => shown?.key && overlay.reload(shown.key)}
            >Try again</Button
          >{/snippet}
      </Alert>
    {:else}
      <p
        class="flex items-center justify-center gap-2 py-16 text-base/6 text-zinc-500 sm:text-sm/6 dark:text-zinc-400"
        role="status"
      >
        <Spinner />Loading…
      </p>
    {/if}
  </SettingsDialog>
{/if}
