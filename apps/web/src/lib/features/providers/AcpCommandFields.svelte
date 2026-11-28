<script lang="ts">
  import { acpArgumentsDescription, argumentRows, type ArgumentRow } from "@canopy/ui/acp-agent";
  import Button from "#lib/shared/ui/Button.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";

  let {
    binaryPath = $bindable(),
    args = $bindable(),
    overrideArgs = $bindable(true),
    inherited,
    error,
  }: {
    binaryPath: string;
    args: ArgumentRow[];
    overrideArgs?: boolean;
    inherited?: { binaryPath: string; launchArgs: readonly string[] };
    error?: string | undefined;
  } = $props();
</script>

<div class="settings-form grid min-w-0 gap-3">
  <Field label="Executable" layout="row" description="The command name or path on the worker." {error}>
    <Input
      bind:value={binaryPath}
      placeholder={inherited?.binaryPath}
      autocomplete="off"
      spellcheck="false"
      class="font-mono"
    />
  </Field>
  {#if inherited}
    <Switch
      name="acp-override-args"
      label="Override launch arguments"
      checked={overrideArgs}
      onchange={(next) => {
        if (next) args = argumentRows(inherited.launchArgs);
        overrideArgs = next;
      }}
    />
  {/if}
  {#if !inherited || overrideArgs}
    <fieldset class="grid min-w-0 gap-2">
      <legend class="mb-1 text-base/6 font-medium sm:text-sm/6">Launch arguments</legend>
      <p class="text-sm/5 text-muted">{acpArgumentsDescription}</p>
      {#each args as arg, index (arg.key)}
        <div class="flex min-w-0 items-center gap-2">
          <Textarea
            rows={1}
            bind:value={arg.value}
            aria-label={`Argument ${index + 1}`}
            autocomplete="off"
            spellcheck="false"
            class="min-w-0 flex-1 font-mono"
          />
          <IconButton
            icon="trash"
            label={`Remove argument ${index + 1}`}
            onclick={() => (args = args.filter((row) => row.key !== arg.key))}
          />
        </div>
      {/each}
      <div>
        <Button size="sm" icon="plus" onclick={() => (args = [...args, ...argumentRows([""])])}>Add argument</Button>
      </div>
    </fieldset>
  {/if}
</div>
