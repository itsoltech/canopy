<script lang="ts">
  import Button from "#lib/shared/ui/Button.svelte";
  import DisabledControlHint from "#lib/shared/ui/DisabledControlHint.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { startIssueThread, type IssuePlace } from "./issue-start.ts";
  import type { IssueRow } from "./issues-api.ts";

  /**
   * The workspaces an issue can start a thread in, each with its own `Start thread`; without one, the new-thread page
   * where the owner chooses the project.
   */
  let { item, places, threadsOn }: { item: IssueRow; places: readonly IssuePlace[]; threadsOn: boolean } = $props();

  const capabilities = useGatewayCapabilities();
  const scope = $derived(capabilities?.clientPreferencesScope ?? "");

  const off = "Turn on Threads to start a thread.";
</script>

<SettingsGroup
  title="Start a thread"
  description={threadsOn ? undefined : "Turn on Threads in Settings → General to start one."}
>
  {#each places as place (place.workspaceId)}
    <SettingsRow title={place.title} description={place.description}>
      <!-- With Threads off the group says it once; a place's own reason shows on touch screens too. -->
      {#if place.blocked && threadsOn}<p class="text-sm/5 text-amber-700 dark:text-amber-400">{place.blocked}</p>{/if}
      {#snippet control()}
        <DisabledControlHint reason={place.blocked} label="Start thread">
          <Button size="sm" disabled={!!place.blocked} onclick={() => startIssueThread(item, scope, place)}
            >Start thread</Button
          >
        </DisabledControlHint>
      {/snippet}
    </SettingsRow>
  {:else}
    <SettingsRow title="No project matches this issue" description="Choose one when the thread opens.">
      {#snippet control()}
        <DisabledControlHint reason={threadsOn ? undefined : off} label="Choose project">
          <Button size="sm" disabled={!threadsOn} onclick={() => startIssueThread(item, scope)}>Choose project</Button>
        </DisabledControlHint>
      {/snippet}
    </SettingsRow>
  {/each}
</SettingsGroup>
