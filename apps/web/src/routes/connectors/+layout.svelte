<script lang="ts">
  import type { Snippet } from "svelte";
  import { page } from "$app/state";
  import { rendererDestinationByName } from "@canopy/ui/settings";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import ModulePage from "#lib/features/navigation/ModulePage.svelte";
  import { provideModuleRoute } from "#lib/features/settings/module-route.svelte.ts";
  import SegmentedLinks from "#lib/shared/ui/SegmentedLinks.svelte";

  /** The Connectors view at full width: its pages (accounts, GitHub, the MCP server) share the title bar and a switch. */
  let { children }: { children: Snippet } = $props();

  const capabilities = useGatewayCapabilities();
  const { connectors, github, mcpServer } = rendererDestinationByName;

  const links = $derived([
    { href: connectors.href, label: "Accounts" },
    { href: github.href, label: github.label },
    ...(capabilities?.supports(mcpServer.href) === false ? [] : [{ href: mcpServer.href, label: mcpServer.label }]),
  ]);

  const current = $derived(links.find((link) => link.href === page.url.pathname)?.href);
  const pageLabel = $derived(current === connectors.href ? undefined : links.find((l) => l.href === current)?.label);

  provideModuleRoute({ scope: "/connectors" });
</script>

<ModulePage title={connectors.label} pageTitle={[connectors.label, pageLabel]}>
  {#snippet subnav()}<SegmentedLinks label="Connectors pages" {links} {current} />{/snippet}
  {@render children()}
</ModulePage>
