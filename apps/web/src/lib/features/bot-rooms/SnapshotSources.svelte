<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";

  let {
    label,
    revision,
    sources,
    missing,
    entries,
    author,
  }: {
    label: string;
    revision: number;
    sources: ui.BotRoomSource[];
    missing: string[];
    entries: ReadonlyMap<string, ui.BotRoomEntry>;
    author: (id: string) => string;
  } = $props();
</script>

<Disclosure summaryClass="py-1 text-sm font-medium">
  {#snippet summary()}{label} · version {revision}{/snippet}
  <ul class="grid gap-1 pt-1 pl-5 text-sm" role="list">
    {#each sources as source (source.entryId)}
      {@const entry = entries.get(source.entryId)}
      <li>
        {#if entry}<a class="rounded focus-ring hover:underline" href={"#entry-" + entry.id}
            >{author(entry.authorBotId)} · reply version {source.revision}</a
          >{:else}Earlier reply · version {source.revision}{/if}
      </li>
    {:else}<li>No replies received.</li>{/each}
    {#if missing.length}<li class="wrap-anywhere">Missing replies · {missing.map(author).join(", ")}</li>{/if}
  </ul>
</Disclosure>
