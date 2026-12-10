<script lang="ts">
  import Input from "#lib/shared/ui/Input.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";

  let {
    name,
    title,
    description,
    value,
    saving,
    onchange,
  }: {
    name: string;
    title: string;
    description: string;
    value: number;
    saving: boolean;
    onchange: (value: number) => void;
  } = $props();

  const percent = $derived(Math.round(value * 1000) / 10);
  let draft = $state<number | null>();

  $effect(() => {
    draft = percent;
  });

  function commit() {
    const next =
      draft === undefined || draft === null || !Number.isFinite(draft)
        ? percent
        : Math.round(Math.min(100, Math.max(0, draft)) * 10) / 10;

    draft = next;

    if (next !== percent) onchange(Math.round(next * 10) / 1000);
  }
</script>

<SettingsRow {title} {description}>
  {#snippet control()}
    <div class="flex items-center gap-2">
      <div class="w-20">
        <Input
          type="number"
          class="min-w-0!"
          {name}
          aria-label={title}
          min={0}
          max={100}
          step={0.1}
          bind:value={draft}
          steppers={false}
          readonly={saving}
          onchange={commit}
          onkeydown={(event) => {
            if (event.key === "Enter" && !event.isComposing) event.currentTarget.blur();
          }}
        />
      </div>
      <span aria-hidden="true" class="text-sm text-zinc-500">%</span>
    </div>
  {/snippet}
</SettingsRow>
