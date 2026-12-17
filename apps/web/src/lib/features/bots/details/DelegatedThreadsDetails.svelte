<script lang="ts">
  import { bots } from "@canopy/contracts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { requestJson } from "#lib/shared/http.ts";
  import { decode } from "#lib/shared/wire.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import DetailsSection from "./DetailsSection.svelte";
  import DelegatedThreadRow from "./DelegatedThreadRow.svelte";

  let { botId, counts, active }: { botId: string; counts: bots.BotDelegatedThreads | null; active: boolean } = $props();
  const overview = useOverview();
  const capabilities = useGatewayCapabilities();
  const available = $derived(capabilities?.supportsMethod("ListBotDelegatedThreads") !== false);
  let page = $state.raw<bots.ListBotDelegatedThreadsResponse>();
  let expanded = $state(false);
  let failed = $state(false);
  let loading = $state(false);
  let refresh = $state(0);

  const entries = $derived(
    (page?.threads ?? []).flatMap((item) => {
      const thread = overview.threads.get(item.threadId);

      return thread && !thread.deletedAt && !thread.archivedAt ? [{ item, thread }] : [];
    }),
  );

  // A chat message replaces the bot object even when the visible panel and thread counts stay the same.
  const visibleBotId = $derived(active ? botId : "");
  const working = $derived(counts?.working);
  const finished = $derived(counts?.finished);

  async function load(id: string, signal: AbortSignal) {
    failed = false;
    loading = true;

    try {
      const body = await requestJson("GET", `/api/bots/${id}/delegated-threads`, undefined, undefined, signal);

      if (!signal.aborted) page = decode(bots.ListBotDelegatedThreadsResponseSchema, body);
    } catch {
      if (!signal.aborted) {
        failed = true;
        page = undefined;
      }
    } finally {
      if (!signal.aborted) loading = false;
    }
  }

  $effect(() => {
    if (!available || working === undefined || finished === undefined) {
      page = undefined;
      failed = false;
      loading = false;

      return;
    }

    if (!visibleBotId) return;
    // The overview publishes counts when work starts or finishes. Titles and tasks stay live independently.
    void overview.resyncs;
    void refresh;
    const controller = new AbortController();
    void load(visibleBotId, controller.signal);

    return () => controller.abort();
  });
</script>

{#if !counts || working || finished || entries.length || failed}
  <DetailsSection title="Delegated threads">
    {#snippet action()}
      {#if available && counts && !failed}
        <IconButton
          icon="arrow-path"
          size="sm"
          label="Refresh delegated threads"
          spin={loading}
          disabled={loading}
          onclick={() => refresh++}
        />
      {/if}
    {/snippet}
    {#if !counts}
      <p class="text-muted">Thread status unavailable</p>
    {:else}
      {#if !entries.length || entries.length > 3 || page?.hasMore || entries.length !== page?.threads.length}
        <p class="text-sm/5 text-muted sm:text-xs/5">{working} working · {finished} finished</p>
      {/if}
      {#if failed}
        <div role="alert" class="flex items-center justify-between gap-2">
          <span>Couldn’t load threads.</span><Button size="sm" onclick={() => refresh++}>Try again</Button>
        </div>
      {:else if entries.length}
        <ul role="list" class="-my-1 min-w-0">
          {#each entries.slice(0, expanded ? undefined : 3) as { item, thread } (item.threadId)}
            <DelegatedThreadRow {item} {thread} />
          {/each}
        </ul>
        {#if entries.length > 3}
          <div>
            <Button size="sm" variant="text" aria-expanded={expanded} onclick={() => (expanded = !expanded)}>
              {expanded
                ? "Show fewer threads"
                : page?.hasMore
                  ? `Show ${entries.length} threads`
                  : `Show all ${entries.length} threads`}
            </Button>
          </div>
        {/if}
      {/if}
    {/if}
  </DetailsSection>
{/if}
