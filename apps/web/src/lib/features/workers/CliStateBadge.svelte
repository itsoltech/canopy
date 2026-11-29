<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { cliInstalled, cliIsCurrent, cliVersion } from "@canopy/domain/release/cli-updates";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import { swap } from "#lib/shared/ui/motion.ts";

  /** Where a CLI stands: installing, failed, behind the latest release, or current (nothing when it cannot tell, e.g. an unknown version). */
  let { item, class: className }: { item: ui.WorkerCliTool; class?: ClassValue } = $props();
  const tool = $derived(item.tool!);

  const installed = $derived(cliInstalled(tool));

  const target = $derived(
    tool.install?.targetVersion && tool.install.targetVersion !== "latest"
      ? ` · ${cliVersion(tool.agentId, tool.install.targetVersion)}`
      : "",
  );

  const state = $derived(
    tool.install?.state === "running"
      ? "installing"
      : tool.install?.state === "failed"
        ? "failed"
        : item.updateAvailable
          ? "update"
          : cliIsCurrent(item)
            ? "current"
            : "",
  );
</script>

{#key state}
  <div in:swap role="status" class={["flex", className]}>
    {#if state === "installing"}<Badge tone="sky">{installed ? "Updating" : "Installing"}{target}</Badge>
    {:else if state === "failed"}<Badge tone="rose">Install failed</Badge>
    {:else if state === "update"}<Badge tone="amber"
        >Update available · {cliVersion(tool.agentId, item.latest?.version ?? "")}</Badge
      >
    {:else if state === "current"}<Badge tone="emerald">Up to date</Badge>{/if}
  </div>
{/key}
