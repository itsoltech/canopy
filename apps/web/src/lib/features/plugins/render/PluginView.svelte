<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import { textTones } from "#lib/shared/ui/tone.ts";
  import type { PluginView } from "../contract.ts";
  import PluginCanvas from "./PluginCanvas.svelte";
  import PluginImage from "./PluginImage.svelte";

  let {
    view,
    assets,
    original,
    onaction,
  }: {
    view: PluginView;
    assets: ReadonlyMap<string, Blob>;
    original?: Snippet;
    onaction: (action: string, value?: string | boolean) => void;
  } = $props();

  const gaps = { none: "gap-0", xs: "gap-1", sm: "gap-2", md: "gap-3", lg: "gap-4" };
  const alignments = { start: "items-start", center: "items-center", end: "items-end", stretch: "items-stretch" };

  const justifications = {
    start: "justify-start",
    center: "justify-center",
    end: "justify-end",
    between: "justify-between",
  };

  const weights = { normal: "font-normal", medium: "font-medium", semibold: "font-semibold" };

  const tones = {
    default: "text-ink",
    muted: "text-muted",
    accent: "text-accent",
    success: textTones.emerald,
    warning: textTones.amber,
    danger: textTones.rose,
  };
</script>

{#snippet renderView(node: PluginView)}
  {#if node.type === "Stack" || node.type === "Row"}
    <div
      class={[
        "flex min-w-0",
        node.type === "Stack" ? "flex-col" : "flex-wrap",
        gaps[node.gap ?? "sm"],
        alignments[node.align ?? (node.type === "Stack" ? "stretch" : "center")],
        justifications[node.justify ?? "start"],
      ]}
    >
      {#each node.children as child}
        {@render renderView(child)}
      {/each}
    </div>
  {:else if node.type === "Text"}
    <span
      class={[
        "min-w-0 text-base/6 wrap-anywhere whitespace-pre-wrap sm:text-sm/6",
        tones[node.tone ?? "default"],
        weights[node.weight ?? "normal"],
      ]}
    >
      {node.text}
    </span>
  {:else if node.type === "Button"}
    <Button variant={node.variant} class="max-w-full min-w-0" onclick={() => onaction(node.action)}>
      <span class="min-w-0 wrap-anywhere whitespace-normal">{node.label}</span>
    </Button>
  {:else if node.type === "Input"}
    <label class="flex min-w-0 flex-col gap-1">
      <span class="text-sm break-words">{node.label}</span>
      <Input
        value={node.value ?? ""}
        placeholder={node.placeholder}
        autocomplete="off"
        maxlength={1024}
        class="w-full min-w-0"
        onchange={(event) => onaction(node.action, event.currentTarget.value)}
        onkeydown={(event) => {
          // The plugin control can be mounted inside a Canopy composer form.
          if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      />
    </label>
  {:else if node.type === "Toggle"}
    <div class="flex min-w-0 items-center gap-2">
      <Switch
        name={`plugin.${node.action}`}
        label={node.label}
        checked={node.checked}
        onchange={(checked) => onaction(node.action, checked)}
      />
      <span class="text-sm break-words" aria-hidden="true">{node.label}</span>
    </div>
  {:else if node.type === "Original"}
    {@render original?.()}
  {:else if node.type === "Canvas"}
    <div class="relative aspect-video w-full min-w-0">
      <PluginCanvas scene={node.scene} {assets} />
    </div>
  {:else if node.type === "Image"}
    <PluginImage blob={assets.get(node.asset)} alt={node.alt} fit={node.fit} />
  {/if}
{/snippet}

{@render renderView(view)}
