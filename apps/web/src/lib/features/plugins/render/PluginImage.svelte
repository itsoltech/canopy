<script lang="ts">
  import { acquireRasterSource, isRasterAsset } from "./raster-assets.ts";

  let {
    blob,
    alt,
    fit = "contain",
  }: {
    blob: Blob | undefined;
    alt: string;
    fit?: "cover" | "contain";
  } = $props();

  let source = $state("");
  let failed = $state(false);

  $effect(() => {
    failed = false;
    source = "";

    if (!isRasterAsset(blob)) return;

    const lease = acquireRasterSource(blob);
    source = lease.url;

    return lease.release;
  });
</script>

{#if source && !failed}
  {#key source}
    <img
      src={source}
      {alt}
      class={["max-h-80 w-full min-w-0", fit === "cover" ? "object-cover" : "object-contain"]}
      decoding="async"
      loading="lazy"
      draggable="false"
      onerror={() => (failed = true)}
    />
  {/key}
{:else if alt}
  <span class="min-w-0 text-base wrap-anywhere text-muted sm:text-sm">{alt}</span>
{/if}
