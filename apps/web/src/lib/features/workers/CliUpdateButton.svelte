<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { cliInstallRequest, cliLabel, cliRowKey } from "@canopy/domain/release/cli-updates";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { cliActions } from "./cli-tools.svelte.ts";

  let { worker, item, disabled }: { worker: ui.Worker; item: ui.WorkerCliTool; disabled: boolean } = $props();
  const cli = cliActions();
  const tool = $derived(item.tool);
  const busy = $derived(!!tool && (tool.install?.state === "running" || !!cli.pending[cliRowKey(worker.id, tool)]));
  const name = $derived(tool && `${cliLabel(tool.provider, tool.label)} on ${worker.name}`);
</script>

{#if tool}
  <IconButton
    size="sm"
    icon="arrow-down-tray"
    class="self-start"
    label={busy ? `Updating ${name}` : `Update ${name}`}
    disabled={disabled || !cliInstallRequest(worker, item)}
    loading={busy}
    onclick={() => void cli.install(worker, item)}
  />
  <span class="sr-only" role="status">{busy ? `Updating ${name}` : ""}</span>
{/if}
