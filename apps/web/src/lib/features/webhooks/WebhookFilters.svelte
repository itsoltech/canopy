<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { byActivity } from "@canopy/domain/thread-activity";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import FilterPicker from "./FilterPicker.svelte";

  let { filters = $bindable(), class: className }: { filters: ui.WebhookFilters; class?: ClassValue } = $props();

  const overview = useOverview();

  const providers = ["Codex", "Claude", "Grok", "Antigravity", "ACP", "OpenAI", "Anthropic"].map((name) => ({
    id: name.toLowerCase(),
    name,
  }));

  const sources = [
    { value: "all", label: "Any source" },
    { value: "mcp", label: "Created through MCP" },
    { value: "other", label: "Created outside MCP" },
  ];

  const source = $derived(filters.createdByMcp === undefined ? "all" : filters.createdByMcp ? "mcp" : "other");

  const projects = $derived(
    overview.ownProjects.flatMap(({ id, name, kind, archivedAt }) =>
      archivedAt ? [] : [{ id, name: kind === "scratch" ? "No project" : name, detail: id.slice(-8) }],
    ),
  );

  const threads = $derived(
    [...overview.threads.values()]
      .filter((thread) => !thread.nodeId && !thread.deletedAt)
      .sort(byActivity)
      .map(({ id, title, projectId }) => ({
        id,
        name: title || "Untitled thread",
        detail: [overview.project(projectId)?.name, id.slice(-8)].filter(Boolean).join(" · "),
      })),
  );
</script>

<div class={["grid min-w-0 grid-cols-1 gap-3", className]}>
  <p class="text-sm/5 text-pretty text-muted">A thread must match every filter you set.</p>
  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
    <FilterPicker label="Projects" items={projects} bind:selected={filters.projectIds} />
    <FilterPicker label="Threads" items={threads} bind:selected={filters.threadIds} />
    <FilterPicker label="Providers" items={providers} bind:selected={filters.providers} />
    <Field label="Thread source">
      <Select
        name="threadSource"
        options={sources}
        value={source}
        onchange={(next) => (filters.createdByMcp = next === "all" ? undefined : next === "mcp")}
      />
    </Field>
  </div>
  <Checkbox name="onlyMainThreads" label="Main threads only" bind:checked={filters.onlyMainThreads} />
</div>
