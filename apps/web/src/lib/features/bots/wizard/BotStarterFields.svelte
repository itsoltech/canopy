<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import Field from "#lib/shared/ui/Field.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import type { BotStarter } from "./starters.ts";

  let {
    starter,
    instructions = $bindable(""),
    disabled,
    class: className,
  }: {
    starter: BotStarter;
    instructions?: string;
    disabled: boolean;
    class?: ClassValue;
  } = $props();

  const settings = useSettings();
</script>

<div class={["grid min-w-0 gap-3", className]}>
  <Field label="Standing instructions" optional>
    <Textarea
      name="bot-instructions"
      bind:value={instructions}
      rows={5}
      maxlength={32000}
      placeholder={settings.tipsEnabled ? "Start with a short summary. Ask me before sharing anything." : undefined}
      {disabled}
    />
  </Field>
  {#if settings.tipsEnabled}
    <div class="grid gap-1 text-base/6 sm:text-sm/6">
      <p class="font-medium">Example task</p>
      <p class="text-pretty">“{starter.examples[1]}”</p>
    </div>
    <p class="text-sm/5 text-pretty text-muted">
      After you create this bot, you can grant it access to {starter.accounts} in Connectors.
    </p>
  {/if}
</div>
