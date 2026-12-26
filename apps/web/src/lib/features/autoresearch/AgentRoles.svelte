<script lang="ts">
  import type { ResearchAgent, ResearchConfig } from "@canopy/domain/autoresearch";
  import type { ClassValue } from "svelte/elements";
  import { effortLevel } from "#lib/features/models/catalog.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { providerLabel } from "#lib/features/threads/labels.ts";
  import { instanceLabel, instanceOf, providerKeyOf } from "#lib/features/threads/providers.ts";

  let { config, class: className }: { config: ResearchConfig; class?: ClassValue } = $props();

  const overview = useOverview();
  const project = $derived(overview.project(config.projectId));
  const workspace = $derived(project?.workspaces.find((place) => place.id === config.workspaceId));
  const worker = $derived(workspace && overview.worker(workspace.workerId));
  const titles = { researcher: "Researcher", implementer: "Implementer", reviewer: "Reviewer" };

  const roles = $derived.by(() => {
    if (config.assignments?.length) return config.assignments;

    const researcher: ResearchAgent = {
      role: "researcher",
      provider: config.provider,
      profileId: config.profileId,
      model: config.model,
      effort: config.effort ?? "",
      reason: "",
    };

    const agents = [researcher];

    if (config.directed)
      agents.push({
        ...researcher,
        role: "implementer",
        model: config.implementerModel || config.model,
        effort: config.implementerEffort || researcher.effort,
      });

    return agents;
  });

  function description(agent: ResearchAgent) {
    const key = providerKeyOf(agent.provider);
    const instance = key && instanceOf(worker, key, agent.profileId);
    const profile = instanceLabel(instance || { id: agent.profileId || "native", label: "" });

    return [providerLabel(agent.provider), profile, agent.effort && effortLevel(agent.effort).label + " effort"]
      .filter(Boolean)
      .join(" · ");
  }
</script>

<dl class={["grid min-w-0 grid-cols-1 gap-3 text-sm/5 wrap-anywhere select-text", className]}>
  {#each roles as agent (agent.role)}
    <div class="grid min-w-0 grid-cols-1 gap-0.5">
      <dt class="font-medium">{titles[agent.role]}</dt>
      <dd>
        <p>{agent.model}</p>
        <p class="text-muted">{description(agent)}</p>
        {#if agent.reason}<p class="text-pretty text-muted">{agent.reason}</p>{/if}
      </dd>
    </div>
  {/each}
</dl>
