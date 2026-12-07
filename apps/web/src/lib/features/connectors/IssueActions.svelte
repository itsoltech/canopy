<script lang="ts">
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import DisabledControlHint from "#lib/shared/ui/DisabledControlHint.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import IconButtonLink from "#lib/shared/ui/IconButtonLink.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { startIssueThread, type IssuePlace } from "./issue-start.ts";
  import type { IssueRow } from "./issues-api.ts";

  /**
   * The title bar actions of an issue: `Start thread` in its one workspace, a menu of them, or on the new-thread page
   * where the owner chooses the project; then `Open in browser` for an http(s) address.
   */
  let { item, places, threadsOn }: { item: IssueRow; places: readonly IssuePlace[]; threadsOn: boolean } = $props();

  const capabilities = useGatewayCapabilities();
  const scope = $derived(capabilities?.clientPreferencesScope ?? "");

  const open = $derived(places.filter((place) => !place.blocked));

  const reason = $derived(
    !threadsOn ? "Turn on Threads to start a thread." : places.length && !open.length ? places[0]?.blocked : undefined,
  );

  const browserHref = $derived.by(() => {
    const url = URL.parse(item.url);

    return url && (url.protocol === "https:" || url.protocol === "http:") ? url.href : undefined;
  });
</script>

{#if open.length > 1 && !reason}
  <DropdownMenu label="Start thread in" placement="bottom-end">
    {#snippet trigger(props)}<Button variant="primary" icon="chat-bubble-left-right" {...props}>Start thread</Button
      >{/snippet}
    {#each open as place (place.workspaceId)}
      <MenuItem description={place.description} onselect={() => startIssueThread(item, scope, place)}
        >{place.title}</MenuItem
      >
    {/each}
  </DropdownMenu>
{:else}
  <DisabledControlHint {reason} label="Start thread">
    <Button
      variant="primary"
      icon="chat-bubble-left-right"
      disabled={!!reason}
      onclick={() => startIssueThread(item, scope, open[0])}>Start thread</Button
    >
  </DisabledControlHint>
{/if}
{#if browserHref}
  <span class="hidden sm:contents">
    <ButtonLink href={browserHref} target="_blank" rel="noopener noreferrer" icon="arrow-top-right-on-square"
      >Open in browser</ButtonLink
    >
  </span>
  <span class="contents sm:hidden">
    <IconButtonLink
      href={browserHref}
      target="_blank"
      rel="noopener noreferrer"
      icon="arrow-top-right-on-square"
      label="Open in browser"
    />
  </span>
{/if}
