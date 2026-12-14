<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Input from "#lib/shared/ui/Input.svelte";

  let {
    kind,
    choices,
    selected = $bindable(),
    all = $bindable(),
    class: className,
  }: {
    kind: "project" | "bot";
    choices: readonly { id: string; name: string }[];
    selected: string[];
    all: boolean;
    class?: ClassValue;
  } = $props();

  let query = $state("");

  const names = $derived.by(() => {
    const items = new Map(choices.map(({ id, name }) => [id, name]));

    for (const id of selected) {
      if (!items.has(id)) items.set(id, id);
    }

    return items;
  });

  const search = $derived(`Find a ${kind}`);

  const filtered = $derived(
    [...names].filter(([, name]) => names.size <= 6 || name.toLowerCase().includes(query.trim().toLowerCase())),
  );

  function toggle(id: string, checked: boolean) {
    selected = checked ? [...selected, id] : selected.filter((value) => value !== id);
  }
</script>

<fieldset class={["grid min-w-0 grid-cols-1 gap-2", className]}>
  <legend class="mb-1.5 font-medium">{kind === "bot" ? "Bots" : "Projects"} that can use this pool</legend>
  <Checkbox
    name={kind === "bot" ? "allBots" : "allProjects"}
    label={`Allow all current and future ${kind}s`}
    bind:checked={all}
  />
  {#if !all}
    {#if names.size > 6}
      <Input
        type="search"
        aria-label={search}
        placeholder={search}
        bind:value={query}
        onkeydown={(event) => {
          if (event.key === "Enter" && !event.isComposing) event.preventDefault();
        }}
      />
      <p class="text-sm/5 text-muted">{selected.length.toLocaleString()} selected</p>
    {/if}
    <div
      class="grid max-h-44 min-w-0 scroll-stable auto-rows-max grid-cols-1 gap-2 overflow-y-auto rounded-lg border border-divider p-3 wrap-anywhere"
    >
      {#each filtered as [id, name] (id)}
        <Checkbox
          name={kind}
          value={id}
          label={name}
          bind:checked={() => selected.includes(id), (checked) => toggle(id, checked)}
        />
      {:else}
        <p class="text-muted">
          {#if names.size}
            No matches. Try another name.
          {:else if kind === "bot"}
            No bots yet. Add one in Bots or allow all future bots.
          {:else}
            No projects yet. Add one in Projects or allow all future projects.
          {/if}
        </p>
      {/each}
    </div>
  {/if}
</fieldset>
