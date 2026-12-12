<script lang="ts">
  import MeshPreview from "./MeshPreview.svelte";
  import type { PreviewProps } from "./props.ts";

  let { format, ...props }: PreviewProps = $props();
</script>

{#if format === "glb" || format === "gltf" || format === "fbx"}
  {#await import("./scene/ScenePreview.svelte")}
    <p role="status" class="p-4 text-sm text-muted">Opening the 3D model…</p>
  {:then module}
    {#key props.file}
      <module.default {...props} {format} />
    {/key}
  {:catch}
    <p role="alert" class="p-4 text-sm text-muted">Could not open the 3D viewer. Reload Canopy and try again.</p>
  {/await}
{:else}
  <MeshPreview {...props} {format} />
{/if}
