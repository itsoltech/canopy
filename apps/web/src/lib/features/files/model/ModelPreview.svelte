<script lang="ts">
  import MeshPreview from "./MeshPreview.svelte";
  import type { PreviewProps } from "./props.ts";

  let { format, file: input, target: source, ...props }: PreviewProps = $props();

  // Workspace notifications rebuild the parent snapshot. Only forward new
  // references to the import effects, including an explicit reload of the same file.
  const file = $derived(input);
  const target = $derived(source);
</script>

{#if format === "glb" || format === "gltf" || format === "fbx"}
  {#await import("./scene/ScenePreview.svelte")}
    <p role="status" class="p-4 text-sm text-muted">Opening the 3D model…</p>
  {:then module}
    {#key file}
      <module.default {...props} {file} {target} {format} />
    {/key}
  {:catch}
    <p role="alert" class="p-4 text-sm text-muted">Could not open the 3D viewer. Reload Canopy and try again.</p>
  {/await}
{:else}
  <MeshPreview {...props} {file} {target} {format} />
{/if}
