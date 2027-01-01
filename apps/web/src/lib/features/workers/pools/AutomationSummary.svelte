<script lang="ts">
  import { automationOn, botChoices } from "@canopy/domain/pool-editor";
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { cost } from "./pools.ts";

  let {
    automation,
    bots,
    hourlyUsd,
    class: className,
  }: {
    automation: ui.PoolAutomation | undefined;
    bots: ui.PoolBot[];
    hourlyUsd: number;
    class?: ClassValue;
  } = $props();

  const names = $derived(new Map(botChoices(bots).map(({ id, name }) => [id, name])));
</script>

<div class={["min-w-0 wrap-anywhere", className]}>
  {#if !automation}
    <p>Bots ask unless they have Full access. Agents can start workers without asking.</p>
    <p>Copy the current commit · No cost limit per task</p>
  {:else if !automationOn(automation)}
    Off for bots and agents
  {:else}
    <p>
      {#if automation.botApproval === "off"}
        Bot requests off
      {:else}
        {automation.botApproval === "ask" ? "Bots need approval" : "Bots skip approval"} ·
        {automation.allBots
          ? "All current and future bots"
          : automation.botIds.map((id) => names.get(id) ?? id).join(", ") || "No bots selected"}
      {/if}
    </p>
    <p>{automation.allowAgents ? "Agents can start workers without asking." : "Agent requests off"}</p>
    <p>
      {automation.source === "ssh" ? "Clone via SSH · " + automation.branches.join(", ") : "Copy the current commit"}
    </p>
    <p class="tabular-nums">
      {#if automation.maxTaskUsd && hourlyUsd === 0}
        Task limit inactive ({cost(automation.maxTaskUsd)})
      {:else}
        {automation.maxTaskUsd ? cost(automation.maxTaskUsd) + " per task" : "No cost limit per task"}
      {/if}
    </p>
  {/if}
</div>
