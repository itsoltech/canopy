<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import PreferenceRow from "./PreferenceRow.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";

  let {
    saved,
    defaultDays,
    loaded,
    toggle,
    duration,
    onsave,
    children,
    class: className,
  }: {
    saved: number;
    defaultDays: number;
    loaded: boolean;
    toggle: { title: string; name: string; description: string };
    duration: { title: string; label: string; name: string };
    onsave: (days: number) => Promise<boolean>;
    children: Snippet;
    class?: ClassValue;
  } = $props();

  const maxDays = 36500;
  const id = $props.id();
  let draft = $state<{ enabled: boolean; days: number | null }>();
  let pending = $state(false);
  const value = $derived(draft ?? { enabled: saved > 0, days: saved || defaultDays });

  const validDays = $derived(
    value.days !== null && Number.isInteger(value.days) && value.days >= 1 && value.days <= maxDays,
  );

  const valid = $derived(!value.enabled || validDays);
  const days = $derived(value.enabled ? (value.days ?? 0) : 0);
  const disabled = $derived(!loaded || pending);

  async function save() {
    if (disabled || !valid || days === saved) return;
    pending = true;

    try {
      if (await onsave(days)) draft = undefined;
    } finally {
      pending = false;
    }
  }
</script>

<form
  class={className}
  onsubmit={(event) => {
    event.preventDefault();
    void save();
  }}
>
  <PreferenceRow
    title={toggle.title}
    description={toggle.description}
    changed={value.enabled}
    onreset={() => {
      if (!disabled) draft = { enabled: false, days: defaultDays };
    }}
  >
    {#snippet control()}
      <Switch
        name={toggle.name}
        label={toggle.title}
        checked={value.enabled}
        {disabled}
        onchange={(enabled) => (draft = { enabled, days: validDays ? value.days : defaultDays })}
      />
    {/snippet}
  </PreferenceRow>
  <SettingsRow title={duration.title}>
    {#snippet control()}
      <div class="flex max-w-full items-center gap-2">
        <div class="w-44 max-w-full">
          <Input
            type="number"
            name={duration.name}
            aria-label={duration.label}
            aria-describedby={id}
            aria-invalid={!valid || undefined}
            inputmode="numeric"
            min={1}
            max={maxDays}
            step={1}
            required={value.enabled}
            disabled={disabled || !value.enabled}
            bind:value={() => value.days, (days) => (draft = { ...value, days: days == null ? null : Number(days) })}
          />
        </div>
        <span class="text-sm/5 text-zinc-500 dark:text-zinc-400">days</span>
      </div>
    {/snippet}
  </SettingsRow>
  <div class="grid gap-1 px-4 pb-4 text-sm/5 text-zinc-500 dark:text-zinc-400">
    <div {id} class="grid gap-1">
      {@render children()}
      <p class="min-h-5" role="status">{!valid ? `Enter a whole number from 1 to ${maxDays} days, then save.` : ""}</p>
    </div>
    <div class="flex justify-end">
      <Button type="submit" loading={pending} disabled={disabled || !valid || days === saved}>Save</Button>
    </div>
  </div>
</form>
