<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import SearchField from "#lib/shared/ui/SearchField.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import ImportCategory from "./ImportCategory.svelte";
  import ImportLibraryRow from "./ImportLibraryRow.svelte";
  import ImportSkillInstall from "./ImportSkillInstall.svelte";
  import { categoryOf, type LibraryCategory } from "./library-categories.ts";
  import type { ImportLibraryState } from "./import-library.svelte.ts";
  import { agentCliName, counted } from "./labels.ts";

  let { library, category }: { library: ImportLibraryState; category: LibraryCategory } = $props();

  const pageSize = 20;
  let limit = $state(pageSize);
  let query = $state("");
  let source = $state("");

  const items = $derived(library.items.filter((item) => categoryOf(item) === category.key));
  const selected = $derived(items.filter((item) => library.isChosen(item.key)));
  const clis = (item: ui.ImportLibraryCandidate) => (item.agentClis.length ? item.agentClis : [item.agentCli]);

  const options = $derived([
    { value: "", label: "All sources" },
    ...[...new Set(items.flatMap(clis))].map((value) => ({ value, label: agentCliName(value) })),
    ...(items.some((item) => item.sharedSkills) ? [{ value: "shared", label: "~/.agents/skills" }] : []),
  ]);

  const filtered = $derived.by(() => {
    const needle = query.trim().toLowerCase();

    return items.filter(
      (item) =>
        (!source || (source === "shared" ? item.sharedSkills : clis(item).includes(source))) &&
        (!needle ||
          [
            item.name,
            item.detail,
            item.proposed,
            ...clis(item).map(agentCliName),
            item.sharedSkills ? "~/.agents/skills" : "",
          ].some((field) => field.toLowerCase().includes(needle))),
    );
  });

  const suggested = $derived(library.suggestions(filtered));

  const hiddenChoices = $derived.by(() => {
    const visible = new Set(filtered.map((item) => item.key));

    return selected.filter((item) => !visible.has(item.key));
  });

  const available = $derived(filtered.filter((item) => item.status === "new" || item.status === "conflict"));
  const others = $derived(filtered.filter((item) => item.status !== "new" && item.status !== "conflict"));

  function clearFilters() {
    source = "";
    query = "";
    limit = pageSize;
  }
</script>

{#if items.length}
  <ImportCategory
    title={category.label}
    count={`${selected.length.toLocaleString("en")} of ${counted(items.length, "item")} selected`}
  >
    <div class="flex flex-wrap items-center gap-2 border-t border-divider px-4 py-3">
      <SearchField
        label={`Search ${category.label.toLowerCase()}`}
        placeholder={`Search ${category.label.toLowerCase()}`}
        class="min-w-40 flex-1"
        bind:value={
          () => query,
          (value) => {
            query = value;
            limit = pageSize;
          }
        }
      />
      <Select
        name={`${category.key}-source`}
        aria-label={`${category.label} source`}
        {options}
        value={source}
        class="w-full sm:w-48"
        onchange={(value) => {
          source = value;
          limit = pageSize;
        }}
      />
    </div>
    <div class="flex flex-wrap items-center gap-2 px-4 pb-3">
      <Button size="sm" disabled={!suggested.length} onclick={() => library.selectSuggestions(suggested)}>
        Select suggested{suggested.length ? ` (${suggested.length.toLocaleString("en")})` : ""}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={selected.length === hiddenChoices.length}
        onclick={() => library.clearChoices(filtered)}>Deselect matches</Button
      >
    </div>
    {#if hiddenChoices.length}
      <div class="flex flex-wrap items-center gap-2 px-4 pb-2 text-base/6 text-muted sm:text-sm/6">
        <p>{counted(hiddenChoices.length, "selected item")} outside these filters</p>
        <Button size="sm" onclick={() => library.clearChoices(hiddenChoices)}>Deselect hidden items</Button>
      </div>
    {/if}
    {#if category.key === "skills"}<ImportSkillInstall {library} />{/if}
    {#if available.length}
      {@render rows(available)}
    {:else if !filtered.length}
      <div class="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <p class="text-base/6 text-muted sm:text-sm/6">No items match these filters.</p>
        <Button size="sm" onclick={clearFilters}>Clear filters</Button>
      </div>
    {/if}
    {#if others.length}
      <Disclosure class="border-t border-divider" summaryClass="px-4 py-2.5">
        {#snippet summary()}
          <span class="text-base/6 text-muted sm:text-sm/6"
            >In Canopy or unavailable ({others.length.toLocaleString("en")})</span
          >
        {/snippet}
        {@render rows(others)}
      </Disclosure>
    {/if}
  </ImportCategory>
{/if}

{#snippet rows(matches: readonly ui.ImportLibraryCandidate[])}
  <ul role="list" class="divide-y divide-divider">
    {#each matches.slice(0, limit) as item (item.key)}
      <ImportLibraryRow {item} {library} />
    {/each}
  </ul>
  {#if matches.length > limit}
    <div class="px-4 py-2">
      <Button size="sm" onclick={() => (limit += pageSize)}
        >Show more ({(matches.length - limit).toLocaleString("en")})</Button
      >
    </div>
  {/if}
{/snippet}
