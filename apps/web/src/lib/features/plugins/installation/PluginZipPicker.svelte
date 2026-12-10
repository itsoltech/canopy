<script lang="ts">
  import { formatBytes } from "@canopy/domain/format";
  import Button from "#lib/shared/ui/Button.svelte";

  /** One plugin ZIP from a drop or the file picker. Reading starts only when the wizard continues. */
  let {
    file = $bindable(),
    disabled,
    onpick,
  }: {
    file: File | undefined;
    disabled: boolean;
    onpick: () => void;
  } = $props();

  let picker = $state<HTMLInputElement>();
  let dragging = $state(false);

  function take(next: File | undefined) {
    if (!next || disabled) return;
    file = next;
    onpick();
  }
</script>

<div
  role="group"
  aria-label="Plugin ZIP"
  class={[
    "grid min-h-44 place-items-center rounded-xl border border-dashed px-5 py-8 text-center transition-colors",
    dragging ? "border-accent bg-accent/5" : "border-zinc-950/15 dark:border-white/15",
  ]}
  ondragenter={(event) => {
    if (event.dataTransfer?.types.includes("Files") && !disabled) dragging = true;
  }}
  ondragover={(event) => {
    if (event.dataTransfer?.types.includes("Files") && !disabled) event.preventDefault();
  }}
  ondragleave={(event) => {
    const next = event.relatedTarget;
    if (!(next instanceof Node && event.currentTarget.contains(next))) dragging = false;
  }}
  ondrop={(event) => {
    dragging = false;
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    take(event.dataTransfer.files[0]);
  }}
>
  {#if file}
    <div class="grid min-w-0 justify-items-center gap-1">
      <p class="max-w-full truncate text-base/6 font-medium sm:text-sm/6"><bdi>{file.name}</bdi></p>
      <p class="text-base/6 text-muted tabular-nums sm:text-sm/6">{formatBytes(file.size)}</p>
      <div class="mt-3">
        <Button {disabled} onclick={() => picker?.click()}>Choose another ZIP</Button>
      </div>
    </div>
  {:else}
    <div class="grid justify-items-center gap-1">
      <p class="text-base/6 font-medium sm:text-sm/6">Drop a plugin ZIP here</p>
      <p class="text-base/6 text-muted sm:text-sm/6">The ZIP needs canopy.plugin.json at its root.</p>
      <div class="mt-3">
        <Button icon="folder-open" data-step-focus {disabled} onclick={() => picker?.click()}>Choose ZIP</Button>
      </div>
    </div>
  {/if}
</div>
<input
  bind:this={picker}
  type="file"
  name="archive"
  accept=".zip,application/zip"
  class="sr-only"
  tabindex="-1"
  aria-hidden="true"
  onchange={(event) => {
    take(event.currentTarget.files?.[0]);
    event.currentTarget.value = "";
  }}
/>
