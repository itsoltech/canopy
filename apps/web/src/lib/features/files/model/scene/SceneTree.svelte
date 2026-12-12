<script lang="ts">
  import Popover from "#lib/shared/ui/Popover.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import type { Appearance, SceneViewer } from "./types.ts";

  let {
    viewer,
    options,
    update,
    select,
  }: {
    viewer: SceneViewer;
    options: Appearance;
    update: (patch: Partial<Appearance>) => void;
    select: (id: number) => void;
  } = $props();

  let query = $state("");
  let count = $state(100);
  const info = $derived(viewer.info);
  const filter = $derived(query.trim().toLowerCase());
  const matches = $derived(filter ? info.nodes.filter((node) => node.name.toLowerCase().includes(filter)) : info.nodes);
  const hidden = $derived(new Set(options.hidden));

  function toggle(id: number) {
    update({ hidden: hidden.has(id) ? options.hidden.filter((v) => v !== id) : [...options.hidden, id] });
  }
</script>

<Popover label="Scene hierarchy" placement="bottom-start" sheet>
  {#snippet trigger(props)}
    <Button {...props} variant="ghost" size="sm" icon="file-tree">Scene</Button>
  {/snippet}
  <div class="flex max-h-[min(30rem,68dvh)] w-full max-w-[calc(100vw-2rem)] flex-col gap-2 p-2 text-sm sm:w-72">
    <div class="px-1 text-xs text-muted">
      {info.meshes === 1 ? "1 mesh" : info.meshes + " meshes"} ·
      {info.materials === 1 ? "1 material" : info.materials + " materials"} ·
      {info.textures === 1 ? "1 texture" : info.textures + " textures"}
    </div>
    <Input
      type="search"
      compact
      placeholder="Find a node or bone"
      aria-label="Find a node or bone"
      bind:value={query}
      oninput={() => (count = 100)}
    />
    <div class="min-h-16 overflow-y-auto overscroll-contain">
      {#each matches.slice(0, count) as node (node.id)}
        {@const selected = node.id === options.selected}
        {@const off = hidden.has(node.id)}
        <div class={["flex items-center gap-1 rounded-md", selected && "bg-brand-500/10"]}>
          <button
            type="button"
            class={[
              "flex min-w-0 flex-1 items-center gap-2 rounded-md py-1.5 pr-1 text-left focus-ring hover:bg-zinc-500/10",
              off && "text-muted",
              selected && "font-medium",
            ]}
            style:padding-left={0.5 + (filter ? 0 : Math.min(node.level, 7) * 0.625) + "rem"}
            aria-pressed={selected}
            title={node.name}
            onclick={() => select(selected ? 0 : node.id)}
          >
            <span class="flex-1 truncate">{node.name}</span>
            {#if node.bone}<span class="text-xs text-muted">Bone</span>{/if}
          </button>
          <IconButton
            size="sm"
            icon={off ? "eye-slash" : "eye"}
            label={(off ? "Show " : "Hide ") + node.name}
            onclick={() => toggle(node.id)}
          />
        </div>
      {:else}
        <p class="p-3 text-center text-muted">No matching nodes</p>
      {/each}
      {#if matches.length > count}
        <Button size="sm" variant="ghost" onclick={() => (count += 100)}>Show more</Button>
      {/if}
    </div>
    <div class="flex items-center gap-1 border-t border-divider pt-2">
      <Button size="sm" variant="ghost" disabled={!options.selected} onclick={() => viewer.focus(options.selected)}
        >Focus</Button
      >
      <Button
        size="sm"
        variant="ghost"
        class="aria-pressed:bg-brand-500/10"
        aria-pressed={options.isolate}
        disabled={!options.selected}
        onclick={() => update({ isolate: !options.isolate })}>Isolate</Button
      >
      <Button
        size="sm"
        variant="ghost"
        disabled={!options.hidden.length && !options.isolate}
        onclick={() => update({ hidden: [], isolate: false })}>Show all</Button
      >
    </div>
  </div>
</Popover>
