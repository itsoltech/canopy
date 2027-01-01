<script lang="ts">
  import type { bots } from "@canopy/contracts";
  import { timestampDate } from "@bufbuild/protobuf/wkt";
  import type { ClassValue } from "svelte/elements";
  import { clock } from "#lib/shared/clock.svelte.ts";
  import { formatDateTime, formatRelative } from "#lib/shared/format.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import InsetList from "#lib/shared/ui/InsetList.svelte";
  import RequestField from "#lib/shared/ui/RequestField.svelte";
  import SearchField from "#lib/shared/ui/SearchField.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import type { Vault } from "./vault.svelte.ts";
  import { actionOptions, activityDetails, filterActivity } from "./vault-activity.ts";

  let { vault, first, class: className }: { vault: Vault; first: bots.PersonalVault; class?: ClassValue } = $props();

  let query = $state("");
  let action = $state("");
  let loading = $state(false);
  let failed = $state(false);
  let older = $state.raw<bots.VaultActivity[]>([]);
  let next = $state<string>();
  const head = $derived(first.activity[0]?.id);
  const initialCursor = $derived(first.nextActivityCursor);
  const cursor = $derived(next ?? initialCursor);
  const activity = $derived([...first.activity, ...older]);
  const matches = $derived(filterActivity(activity, query, action));
  const seen = new Set<string>();
  let controller: AbortController;

  // A refresh on focus can change the first page. Keep the filters, but never mix pages from different reads.
  $effect(() => {
    void head;
    void initialCursor;
    controller = new AbortController();
    seen.clear();
    older = [];
    next = undefined;
    loading = false;
    failed = false;

    return () => controller.abort();
  });

  async function loadMore() {
    if (loading || !cursor) return;

    const { signal } = controller;
    loading = true;
    failed = false;

    try {
      const page = await vault.olderActivity(cursor, signal);

      if (signal.aborted) return;

      const ids = new Set(activity.map((item) => item.id));

      const extra = page.activity.filter((item) => {
        if (item.id && ids.has(item.id)) return false;
        ids.add(item.id);

        return true;
      });

      older = [...older, ...extra];
      seen.add(cursor);
      next = seen.has(page.nextActivityCursor) ? "" : page.nextActivityCursor;
    } catch {
      if (!signal.aborted) failed = true;
    } finally {
      if (!signal.aborted) loading = false;
    }
  }
</script>

<div class={["grid min-w-0 gap-4 text-base/6 sm:text-sm/6", className]}>
  {#if activity.length || cursor}
    <div class="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_13rem]">
      <SearchField
        bind:value={query}
        label="Search by bot, website or task"
        placeholder="Search by bot, site or task"
        spellcheck={false}
      />
      <Select aria-label="Filter by action" options={actionOptions} bind:value={action} />
    </div>
    {#if cursor}
      <p role="status" class="text-sm/5 text-muted">
        Filters cover {activity.length.toLocaleString()} loaded {activity.length === 1 ? "event" : "events"}.
      </p>
    {/if}
    {#if matches.length}
      <InsetList label="Vault activity">
        {#each matches as item (item)}
          {@const details = activityDetails(item)}
          <li class="grid min-w-0 gap-2 p-4">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3">
              <h3 class="font-semibold">{details.heading}</h3>
              {#if item.createdAt}
                {@const date = timestampDate(item.createdAt)}
                {@const exact = formatDateTime(item.createdAt)}
                <time class="text-sm/5 text-muted" datetime={date.toISOString()} title={exact}>
                  {clock.now - date.getTime() < 3600000 ? formatRelative(item.createdAt, clock.now) : exact}
                </time>
              {:else}
                <span class="text-sm/5 text-muted">Time unavailable</span>
              {/if}
            </div>
            <dl class="grid min-w-0 gap-1 text-sm/5 max-sm:*:grid-cols-[4rem_minmax(0,1fr)]">
              <RequestField label="Bot"><bdi>{item.botName || item.botId || "None recorded"}</bdi></RequestField>
              <RequestField label="Website"><bdi dir="ltr">{item.origin || "None recorded"}</bdi></RequestField>
              {#if item.purpose || !item.taskId}
                <RequestField label="Task"><bdi>{item.purpose || "None recorded"}</bdi></RequestField>
              {/if}
              {#if item.taskId}
                <RequestField label="Task ID"><bdi>{item.taskId}</bdi></RequestField>
              {/if}
              <RequestField label="Type">{details.operation}</RequestField>
              <RequestField label="Fields">{details.fields}</RequestField>
              {#if details.result}
                <RequestField label="Result">{details.result}</RequestField>
              {/if}
            </dl>
          </li>
        {/each}
      </InsetList>
    {:else}
      <p role="status" class="font-medium">No matching activity</p>
    {/if}
    {#if failed}
      <Alert tone="error">Canopy couldn’t load older activity. Check your connection.</Alert>
    {/if}
    {#if cursor}
      <Button {loading} onclick={() => void loadMore()}>{failed ? "Try again" : "Load older activity"}</Button>
    {/if}
  {:else}
    <p role="status" class="font-medium">No vault activity yet</p>
  {/if}
</div>
