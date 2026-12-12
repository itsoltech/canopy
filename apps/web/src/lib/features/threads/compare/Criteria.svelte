<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import { formatCount } from "#lib/shared/format.ts";
  import type { Comparison } from "./comparison.svelte.ts";
  import type { Criterion } from "./reviews.ts";

  let { comparison, class: className }: { comparison: Comparison; class?: ClassValue } = $props();

  let name = $state("");
  let open = $state(true);
  const criteria = $derived(comparison.review.criteria);
  const values = ["", "A", "B", "Tie"] as const;
  const options = values.map((value) => ({ value, label: value || "Skip" }));
  const duplicate = $derived(criteria.some((criterion) => criterion.name.toLowerCase() === name.trim().toLowerCase()));

  function add(event: SubmitEvent) {
    event.preventDefault();

    if (!name.trim() || duplicate) return;
    comparison.update({ criteria: [...criteria, { name: name.trim(), pick: "" }] });
    name = "";
  }

  function rate(row: Criterion, value: string) {
    const pick = values.find((candidate) => candidate === value);

    if (pick === undefined) return;
    comparison.update({ criteria: criteria.map((entry) => (entry === row ? { ...row, pick } : entry)) });
  }
</script>

<Disclosure bind:open class={["min-w-0 text-base/6 sm:text-sm/6", className]} summaryClass="py-2 font-medium">
  {#snippet summary()}Criteria{criteria.length ? ` (${formatCount(criteria.length)})` : ""}{/snippet}
  <div class="grid max-h-[28dvh] min-w-0 gap-2 overflow-y-auto px-1 pb-3">
    {#each criteria as row (row.name)}
      <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p class="min-w-0 flex-1 basis-44 wrap-anywhere">{row.name}</p>
        <div class="flex items-center gap-2">
          <SegmentedChoice
            label={`Better answer for ${row.name}`}
            {options}
            disabled={!comparison.ready || !!comparison.checking}
            bind:value={() => row.pick, (value) => rate(row, value)}
          />
          <IconButton
            label={`Remove “${row.name}”`}
            size="sm"
            icon="x-mark"
            onclick={() => comparison.update({ criteria: criteria.filter((entry) => entry !== row) })}
          />
        </div>
      </div>
    {/each}
    <form class="flex min-w-0 items-end gap-2 py-1" onsubmit={add}>
      <label class="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
        New criterion
        <span class="min-w-0 flex-1 basis-44">
          <Input name="criterion" bind:value={name} maxlength={160} placeholder="Response time" />
        </span>
      </label>
      <Button type="submit" disabled={!name.trim() || duplicate}>Add</Button>
    </form>
    {#if duplicate}<p role="status">This criterion already exists. Enter a different one.</p>{/if}
  </div>
</Disclosure>
