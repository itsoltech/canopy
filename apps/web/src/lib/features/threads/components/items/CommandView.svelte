<script lang="ts">
  import { ItemStatus, type CommandExecution } from "@canopy/contracts";
  import { commandStatus } from "@canopy/domain/items";
  import { previewLine } from "@canopy/domain/first-line";
  import { formatDuration } from "#lib/shared/format.ts";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import ItemFrame from "./ItemFrame.svelte";
  import OutputBlock from "./OutputBlock.svelte";
  import CodeBlock from "#lib/shared/ui/CodeBlock.svelte";

  /** Shell command: command line, exit code, duration; output streams in while it runs. */
  let {
    command,
    status,
    streaming = false,
  }: { command: CommandExecution; status: ItemStatus; streaming?: boolean } = $props();

  const preview = $derived(previewLine(command.command));
  const rowStatus = $derived(commandStatus(status, command.exitCode));
  const exitCode = $derived(rowStatus === ItemStatus.FAILED ? undefined : command.exitCode);
</script>

<ItemFrame icon="command-line" status={rowStatus}>
  {#snippet title()}
    <code class="block truncate font-mono text-xs/6 text-zinc-800 dark:text-zinc-200">{preview}</code>
  {/snippet}
  {#snippet aside()}
    {#if command.durationMs > 0n}<span>{formatDuration(command.durationMs)}</span>{/if}
    {#if exitCode !== undefined}<Badge tone={exitCode === 0 ? "emerald" : "neutral"}>Exit {exitCode}</Badge>{/if}
  {/snippet}
  <CodeBlock text={command.command} label={preview} data-quote-kind="code" data-quote-lang="sh" />
  {#if command.cwd}<p class="truncate font-mono text-xs/5 text-zinc-500 dark:text-zinc-400" title={command.cwd}>
      in {command.cwd}
    </p>{/if}
  <OutputBlock
    quoteKind="command_output"
    output={command.output}
    blob={command.outputBlob}
    label="Output of {preview}"
    empty={status === ItemStatus.IN_PROGRESS ? "Waiting for output…" : "No output."}
    {streaming}
  />
</ItemFrame>
