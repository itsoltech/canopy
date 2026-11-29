<script lang="ts">
  import SearchField from "#lib/shared/ui/SearchField.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import { agentCliName } from "./labels.ts";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import { periodOf, type ImportState } from "./import-state.svelte.ts";

  /** Filters of the thread list; every change selects what matches again (docs/import.md). */
  let { imports }: { imports: ImportState } = $props();

  const agents = $derived([
    { value: "", label: "All sources" },
    ...[...new Set(imports.scan?.overview.filter((source) => !source.problem).map((source) => source.agentCli))].map(
      (value) => ({ value, label: agentCliName(value) }),
    ),
  ]);

  const periods = [
    { value: "7d", label: "7 days" },
    { value: "30d", label: "30 days" },
    { value: "90d", label: "90 days" },
    { value: "all", label: "All time" },
  ];
</script>

<div class="flex flex-col gap-3 px-4 py-3">
  <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
    <Select
      name="threadSource"
      aria-label="Thread source"
      options={agents}
      class="w-full sm:w-48"
      value={imports.agentClis[0] ?? ""}
      onchange={(value) => {
        if (value === (imports.agentClis[0] ?? "")) return;
        imports.agentClis = value ? [value] : [];
        imports.refilter();
      }}
    />
    <SegmentedChoice
      label="Last activity"
      options={periods}
      class="flex-wrap"
      bind:value={
        () => imports.period,
        (value) => {
          if (value === imports.period) return;
          imports.period = periodOf(value);
          imports.refilter();
        }
      }
    />
  </div>
  <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
    <SearchField
      label="Search titles"
      placeholder="Search titles"
      bind:value={() => imports.searchDraft, (value) => imports.setSearch(value)}
      class="w-full sm:w-72"
    />
    <div class="flex items-center gap-3 text-base/6 text-zinc-700 sm:text-sm/6 dark:text-zinc-300">
      <Switch
        name="includeSubagents"
        label="Include subagent threads"
        bind:checked={
          () => imports.includeSubagents,
          (value) => {
            imports.includeSubagents = value;
            imports.refilter();
          }
        }
      />
      <span aria-hidden="true">Subagent threads</span>
    </div>
  </div>
</div>
