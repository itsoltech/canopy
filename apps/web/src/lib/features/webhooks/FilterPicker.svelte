<script lang="ts">
  import { isEntityId, splitId } from "@canopy/domain/computers";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import PickerRow from "#lib/shared/ui/PickerRow.svelte";
  import PickerTrigger from "#lib/shared/ui/PickerTrigger.svelte";
  import SearchPicker from "#lib/shared/ui/SearchPicker.svelte";
  import { toggle } from "./webhook-options.ts";

  let {
    label,
    items,
    selected = $bindable(),
    class: className,
  }: {
    label: "Projects" | "Threads" | "Providers";
    items: { id: string; name: string; detail?: string }[];
    selected: string[];
    class?: ClassValue;
  } = $props();

  const id = $props.id();
  let query = $state("");
  const noun = $derived(label.toLowerCase());
  const byId = $derived(new Map(items.map((item) => [item.id, item])));
  const names = $derived(selected.map((key) => byId.get(key)?.name || key));
  const summary = $derived(names.length ? names.join(", ") : `All ${noun}`);

  // A webhook may refer to a thread outside the live index. Keep those IDs visible and removable.
  const choices = $derived.by(() => {
    const saved = selected.map((key) => byId.get(key) ?? { id: key, name: key });
    const extra = query.trim().toLowerCase();

    if (
      label !== "Providers" &&
      isEntityId(extra) &&
      !splitId(extra).node &&
      !byId.has(extra) &&
      !selected.includes(extra)
    )
      saved.push({ id: extra, name: extra });

    return [...saved, ...items.filter((item) => !selected.includes(item.id))];
  });
</script>

<div class={["grid min-w-0 grid-cols-1 gap-1.5", className]}>
  <label for={id} class="text-base/6 font-medium sm:text-sm/6">{label}</label>
  <SearchPicker
    label="Choose {noun}"
    searchLabel="Search {noun}"
    placeholder={label === "Providers" ? "Search providers" : "Name or ID"}
    items={choices}
    key={(item) => item.id}
    text={(item) => [item.name, item.detail, item.id].join(" ")}
    bind:query
    selectedKeys={selected}
    disabled={(item) => selected.length >= 64 && !selected.includes(item.id)}
    onselect={(item) => (selected = toggle(selected, item.id))}
  >
    {#snippet trigger(props)}
      <PickerTrigger
        {...props}
        {id}
        title={summary}
        text={names.length > 1 ? `${names.length} selected` : summary}
        icon="chevron-up-down"
      />
    {/snippet}
    {#snippet option(item, state)}
      <PickerRow title={item.name} detail={item.detail} selected={state.selected} class="w-full" />
    {/snippet}
    {#snippet empty()}No matching {noun}{/snippet}
    {#snippet footer()}
      {#if selected.length >= 64}<p class="text-sm/5 text-muted">Choose up to 64 {noun}.</p>{/if}
      <Button variant="ghost" size="sm" disabled={!selected.length} onclick={() => (selected = [])}
        >Clear selection</Button
      >
    {/snippet}
  </SearchPicker>
</div>
