<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import type { ui } from "@canopy/contracts";
  import { noteScopeLabel } from "@canopy/domain/memory-scopes";
  import { formatEnglishDateTime, isoDateTime } from "#lib/shared/format.ts";
  import Badge from "#lib/shared/ui/Badge.svelte";

  let { note, heading, class: className }: { note: ui.MemoryNote; heading?: string; class?: ClassValue } = $props();
</script>

<div class={["grid min-w-0 grid-cols-1 wrap-anywhere", className]}>
  {#if heading}
    <div>
      <h3 class="font-medium">{heading}</h3>
      <p class="text-base/6 font-medium select-text sm:text-sm/6">{note.title}</p>
      <p class="text-sm/5 text-muted select-text">{noteScopeLabel(note)}</p>
    </div>
  {/if}
  <p class="text-base/6 whitespace-pre-wrap select-text sm:text-sm/6">{note.body}</p>
  {#if note.aliases.length}
    <div>
      <h3 class="text-sm/5 font-medium">Aliases</h3>
      <ul role="list" class="mt-1 grid gap-1 text-base/6 text-muted sm:text-sm/6">
        {#each note.aliases as alias}<li class="whitespace-pre-wrap select-text">{alias}</li>{/each}
      </ul>
    </div>
  {/if}
  <div class="flex flex-wrap items-center gap-2 text-sm/5 text-muted tabular-nums sm:text-xs/5">
    {#if note.pinned}<Badge compact>Pinned</Badge>{/if}
    {#if note.createdAt}
      <time datetime={isoDateTime(note.createdAt)}>Created {formatEnglishDateTime(note.createdAt)}</time>
    {/if}
    {#if note.updatedAt && (!note.createdAt || note.revision > 1)}
      <time datetime={isoDateTime(note.updatedAt)}>Updated {formatEnglishDateTime(note.updatedAt)}</time>
    {/if}
  </div>
</div>
