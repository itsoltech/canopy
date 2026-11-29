<script lang="ts">
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import WhatsNewEntries from "./WhatsNewEntries.svelte";
  import WhatsNewFilter from "./WhatsNewFilter.svelte";
  import WhatsNewRange from "./WhatsNewRange.svelte";
  import WhatsNewTimeline from "./WhatsNewTimeline.svelte";
  import { channelName, type NoteType } from "./whats-new-view.ts";
  import { whatsNew as notes } from "./whats-new.svelte.ts";

  let kind = $state<NoteType | "all">("all");

  const views = [
    { value: "update", label: "Since update" },
    { value: "recent", label: "Recent releases" },
  ];

  const shown = $derived(
    notes.range ? notes.range.entries.filter((entry) => kind === "all" || entry.type === kind) : [],
  );
</script>

<Dialog bind:open={notes.open} title="What's new" size="lg" onexited={() => (kind = "all")}>
  <div class="grid min-w-0 gap-5">
    {#if notes.previous}
      <SegmentedChoice
        label="Release notes view"
        options={views}
        bind:value={() => (notes.recent ? "recent" : "update"), (value) => (notes.recent = value === "recent")}
      />
    {:else}
      <p class="flex flex-wrap items-center gap-2 text-base/6 text-muted tabular-nums sm:text-sm/6">
        Canopy <span class="font-medium text-ink">{notes.current}</span>
        <span aria-hidden="true">·</span>
        {channelName(notes.current)}
      </p>
    {/if}
    {#if notes.pending}<p class="text-base/6 text-muted sm:text-sm/6" role="status">Loading release notes…</p>
    {:else if notes.error}{@render retry(notes.error)}
    {:else if notes.index}
      {#if notes.recent}
        {#if !notes.index.releases.some((release) => release.version === notes.current) && notes.releases.length}
          {@render retry("Notes for this version are not available yet.")}
        {/if}
        {#if notes.releases.length}
          <WhatsNewTimeline releases={notes.releases} current={notes.current} previous={notes.previous} />
        {:else}{@render retry("Release notes are not available yet.")}{/if}
      {:else if notes.range}
        <WhatsNewRange from={notes.previous} to={notes.current} releases={notes.range.releases} />
        {#if notes.range.incomplete}{@render retry("Some release notes are not available yet.")}{/if}
        <div class="grid min-w-0 gap-4">
          <WhatsNewFilter entries={notes.range.entries} bind:value={kind} />
          <WhatsNewEntries entries={shown} />
        </div>
      {/if}
    {/if}
  </div>
  {#snippet footer()}<div class="flex items-center gap-2 text-sm/5">
      <Icon name="github" />
      <TextLink href="https://github.com/itsoltech/canopy/releases" target="_blank" rel="noreferrer"
        >View all releases on GitHub</TextLink
      >
    </div>{/snippet}
</Dialog>

{#snippet retry(message: string)}
  <div
    class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg bg-zinc-950/2.5 px-3 py-2 dark:bg-white/3"
  >
    <p class="text-base/6 text-pretty text-muted sm:text-sm/6" role="status">{message}</p>
    <Button size="sm" onclick={() => notes.load()}>Retry</Button>
  </div>
{/snippet}
