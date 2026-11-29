<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import CodeBlock from "#lib/shared/ui/CodeBlock.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import CliProblem from "./CliProblem.svelte";
  import ProviderIcon from "#lib/features/models/ProviderIcon.svelte";
  import { providerKeyOf } from "#lib/features/threads/providers.ts";
  import {
    cliInstalled,
    cliInstallRequest,
    cliProduct,
    cliRowKey,
    installedCliVersion,
  } from "@canopy/domain/release/cli-updates";
  import CliAlternatives from "./CliAlternatives.svelte";
  import CliStateBadge from "./CliStateBadge.svelte";
  import InlineCommand from "./InlineCommand.svelte";
  import { cliActions, cliLabel, methodLabel, sentence } from "./cli-tools.svelte.ts";
  import { cliManagedExternally } from "@canopy/domain/release/update-actions";
  import { cliExternalInstructions } from "./cli-update-instructions.ts";

  /** One provider CLI on a worker: version and install method, update state, and the one action allowed. */
  let {
    worker,
    item,
    disabled = false,
    class: className,
  }: { worker: ui.Worker; item: ui.WorkerCliTool; disabled?: boolean; class?: ClassValue } = $props();

  const actions = cliActions();
  const tool = $derived(item.tool!);
  const key = $derived(cliRowKey(worker.id, tool));
  const provider = $derived(providerKeyOf(tool.provider));
  const request = $derived(cliInstallRequest(worker, item));
  const installing = $derived(tool.install?.state === "running");
  const external = $derived(cliManagedExternally(item));

  const installed = $derived(cliInstalled(tool));

  const where = $derived([cliProduct(tool), methodLabel(tool.method), tool.path].filter(Boolean).join(" · "));

  /** A command to run on the machine instead: a package manager's, or an installer this platform has no recipe for. */
  const manual = $derived(
    !item.action && tool.manualCommand && (item.managedBy || !installed) ? tool.manualCommand : "",
  );
</script>

<div class={["grid grid-cols-1 gap-3", className]}>
  <div class="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
    <!-- Stacked on phones, the copy still takes the full width so the path truncates instead of overflowing. -->
    <div class="min-w-0 flex-1 self-stretch sm:self-auto">
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
        {#if provider}<ProviderIcon {provider} agentId={tool.agentId} />{/if}
        <p class="break-anywhere min-w-0 text-base/6 font-medium text-ink sm:text-sm/6">
          {cliLabel(tool.provider, tool.label)}
          <span class="font-mono font-normal text-zinc-500 tabular-nums dark:text-zinc-400"
            >{installedCliVersion(tool)}</span
          >
        </p>
        <CliStateBadge {item} />
      </div>
      {#if installed}<p
          class="truncate text-sm/5 text-zinc-500 dark:text-zinc-400"
          title={tool.resolvedPath || tool.path}
        >
          {where}
        </p>{/if}
      <CliProblem
        message="Could not read the installed version. Check the command on this worker."
        detail={tool.versionError}
      />
      <CliProblem message="Could not check the latest version. Try checking again." detail={item.latest?.error} />
    </div>
    {#if item.action && !external}
      <div class="flex shrink-0 items-center gap-3">
        {#if item.blockedReason && !installing}<p class="text-sm/5 text-zinc-500 dark:text-zinc-400">
            {item.blockedReason}
          </p>{/if}
        <Button
          size="sm"
          icon={item.action === "install" ? "plus" : "arrow-up"}
          loading={installing || actions.pending[key]}
          disabled={disabled || !request}
          onclick={() => void actions.install(worker, item)}
        >
          {item.action === "install" ? "Install" : "Update"}
        </Button>
      </div>
    {/if}
  </div>

  {#if !item.action && item.blockedReason}<p class="text-sm/5 text-muted">{item.blockedReason}</p>{/if}
  {#if item.managedBy && !item.action}
    <p class="text-sm/5 text-pretty text-zinc-500 dark:text-zinc-400">
      Managed by {item.managedBy}{manual ? " — update it there:" : "."}{#if !manual && tool.detail}
        {sentence(tool.detail)}{/if}
    </p>
  {:else if !manual && !installing && (external || (!item.action && tool.detail))}
    <p class="text-sm/5 text-pretty break-words text-zinc-500 dark:text-zinc-400">
      {external ? cliExternalInstructions(item) : sentence(tool.detail)}
    </p>
  {/if}
  {#if manual}<InlineCommand text={manual} />{/if}
  <CliAlternatives alternatives={tool.alternatives} />

  <CliProblem message="Could not start the installer. Check this CLI and retry." detail={actions.errors[key]} />
  <CliProblem
    message="Installation failed. Review the details and retry."
    detail={tool.install?.state === "failed" ? tool.install.error : undefined}
  />

  {#if item.log.length > 0}
    <Disclosure open={installing} summaryClass="py-1 text-sm/5 text-zinc-500 dark:text-zinc-400">
      {#snippet summary()}{installing ? "Installer output" : "Last installer output"}{/snippet}
      <CodeBlock
        class="mt-2 max-h-64"
        text={item.log.join("\n")}
        label={`${cliLabel(tool.provider, tool.label)} installer output`}
      />
    </Disclosure>
  {/if}
</div>
