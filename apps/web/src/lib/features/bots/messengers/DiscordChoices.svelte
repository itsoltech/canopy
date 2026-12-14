<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Combobox from "#lib/shared/ui/Combobox.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Popover from "#lib/shared/ui/Popover.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import { splitMessengerIds } from "./providers.ts";

  let {
    label,
    description,
    action,
    items,
    value = $bindable(),
    disabled,
    class: className,
  }: {
    label: string;
    description: string;
    action: string;
    items: ui.DiscordChoice[];
    value: string;
    disabled: boolean;
    class?: ClassValue;
  } = $props();

  const byId = $derived(new Map(items.map((item) => [item.id, item])));

  // Missing directory entries still represent saved permissions. Only explicit edits change them.
  const selected = $derived(splitMessengerIds(value));

  function toggle(id: string) {
    value = (selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id]).join(", ");
  }

  function name(item: ui.DiscordChoice) {
    return [item.name === item.id ? "" : item.name, item.server].filter(Boolean).join(" · ");
  }
</script>

<div class={["grid min-w-0 gap-1", className]}>
  <div class="flex flex-wrap items-center justify-between gap-2">
    <p class="font-medium">{label}</p>
    <Popover label={action} placement="bottom-end" sheet class="w-[min(22rem,calc(100vw-1rem))]">
      {#snippet trigger(props)}
        <Button {...props} size="sm" {disabled}>{action}</Button>
      {/snippet}
      <Combobox
        inline
        autofocus
        multiple
        {items}
        label={action}
        name="discord-search"
        class="max-h-[min(24rem,var(--float-available-height,24rem))] in-data-sheet:max-h-[70dvh]"
        key={(item) => item.id}
        text={(item) => `${name(item)} ${item.id}`}
        selectedKeys={selected}
        onselect={(item) => toggle(item.id)}
        onkeydown={(event, active) => {
          // Enter without a match must not submit the enclosing bot settings form.
          if (!active && event.key === "Enter" && !event.isComposing) event.preventDefault();
        }}
      >
        {#snippet option(item, state)}
          <div class="flex min-w-0 items-center gap-2">
            <div class="min-w-0 flex-1">
              {#if name(item)}<TruncatedText text={name(item)} />{/if}
              <span class="text-sm/5 text-zinc-500 sm:text-xs/4 dark:text-zinc-400">{item.id}</span>
            </div>
            {#if state.selected}<Icon name="check" />{/if}
          </div>
        {/snippet}
        {#snippet empty()}No matches. Use “Enter IDs” to add an ID.{/snippet}
      </Combobox>
    </Popover>
  </div>
  <p class="text-sm/5 text-pretty text-zinc-500 dark:text-zinc-400">{description}</p>
  {#each selected as id (id)}
    {@const item = byId.get(id)}
    {@const title = item && name(item)}
    <div class="flex min-w-0 items-center gap-2">
      <p class="min-w-0 flex-1 wrap-anywhere select-text">
        {#if title}<bdi>{title}</bdi>{/if}
        <span class="text-sm text-zinc-500 dark:text-zinc-400">{id}</span>
      </p>
      <IconButton icon="x-mark" size="sm" label={`Remove ${title || id}`} {disabled} onclick={() => toggle(id)} />
    </div>
  {/each}
</div>
