<script lang="ts">
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Popover from "#lib/shared/ui/Popover.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import SceneSlider from "./SceneSlider.svelte";
  import type { Appearance } from "./types.ts";

  let { options, update }: { options: Appearance; update: (patch: Partial<Appearance>) => void } = $props();
  const percent = (value: number) => Math.round(value * 100) + "%";

  const toggles = [
    { key: "lighting", label: "Lighting" },
    { key: "studio", label: "Studio reflections" },
    { key: "shadows", label: "Shadows" },
  ] as const;

  const enabled = $derived(options.surface === "material" || options.surface === "solid");
</script>

<Popover label="Lighting" placement="bottom-end">
  {#snippet trigger(props)}
    <IconButton {...props} icon="sun" size="sm" label="Lighting" disabled={!enabled} />
  {/snippet}
  <div class="grid w-56 gap-3 p-3 text-sm text-ink">
    {#each toggles as { key, label } (key)}
      <label class="flex items-center justify-between gap-2 has-disabled:text-muted">
        {label}
        <Switch
          name={key}
          {label}
          size="sm"
          disabled={key !== "lighting" && !options.lighting}
          checked={options[key]}
          onchange={(value) => update({ [key]: value })}
        />
      </label>
    {/each}
    <div class="mx-1 flex flex-col gap-1">
      <span class="flex justify-between"
        >Intensity <span class="text-muted tabular-nums">{percent(options.intensity)}</span></span
      >
      <SceneSlider
        label="Light intensity"
        value={options.intensity - 0.1}
        max={options.lighting ? 2.9 : 0}
        step={0.1}
        format={(v) => percent(v + 0.1)}
        changed={(value) => update({ intensity: Math.round(value * 100 + 10) / 100 })}
      />
    </div>
  </div>
</Popover>
