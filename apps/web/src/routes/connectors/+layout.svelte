<script lang="ts">
  import type { Snippet } from "svelte";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { rendererDestinationByName } from "@canopy/ui/settings";
  import { connectorHref, connectorTask, takeConnectorTask } from "#lib/features/connectors/connector-task.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import ModulePage from "#lib/features/navigation/ModulePage.svelte";
  import { provideModuleRoute } from "#lib/features/settings/module-route.svelte.ts";
  import SegmentedLinks from "#lib/shared/ui/SegmentedLinks.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";

  /** The Connectors pages share the title bar and a switch. */
  let { children }: { children: Snippet } = $props();

  const capabilities = useGatewayCapabilities();
  const { connectors, github, mcpServer, webhooks } = rendererDestinationByName;

  const pages = $derived([
    { href: connectors.href, label: "Accounts" },
    { href: github.href, label: github.label },
    ...[mcpServer, webhooks].filter(({ href }) => capabilities?.supports(href) !== false),
  ]);

  const task = $derived(connectorTask(page.url.searchParams));
  const links = $derived(pages.map(({ href, label }) => ({ href: connectorHref(href), label })));
  const current = $derived(connectorHref(page.url.pathname));

  const pageLabel = $derived(
    page.url.pathname === connectors.href ? undefined : links.find((l) => l.href === current)?.label,
  );

  provideModuleRoute({ scope: "/connectors" });

  $effect(() => {
    const scope = capabilities?.clientPreferencesScope;

    if (!scope || page.shallow || page.url.pathname !== connectors.href || page.url.search || page.url.hash) return;
    const target = takeConnectorTask(scope);

    if (target) void goto(target, { replace: true, reset: false, state: page.state });
  });
</script>

<ModulePage title={connectors.label} pageTitle={[connectors.label, pageLabel]}>
  {#snippet subnav()}
    <div class="@container flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <SegmentedLinks
        label="Connectors pages"
        {links}
        {current}
        class={[links.length === 4 && "@max-sm:flex-wrap @max-sm:*:grow @max-sm:*:basis-2/5"]}
      />
      {#if task}
        <p class="min-w-0 text-base/6 wrap-anywhere sm:text-sm/6">
          <TextLink href={task.href}>Back to “{task.title}”</TextLink>
        </p>
      {/if}
    </div>
  {/snippet}
  {@render children()}
</ModulePage>
