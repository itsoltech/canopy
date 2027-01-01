<script lang="ts">
  import type { ResearchAsset } from "@canopy/domain/autoresearch";
  import type { ClassValue } from "svelte/elements";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import { cloneHref } from "./api.ts";
  import FileVersions from "./FileVersions.svelte";
  import type { RunFiles } from "./saved-files.ts";

  let {
    saved,
    index,
    files,
    class: className,
  }: {
    saved: RunFiles;
    index: number;
    files: readonly ResearchAsset[];
    class?: ClassValue;
  } = $props();

  const result = $derived(saved.results.get(index));
  const pending = $derived(!!result && "busy" in result);
</script>

<section class={["grid min-w-0 grid-cols-1 gap-2 text-sm/5 wrap-anywhere", className]}>
  {#if index !== -1}<h3 class="font-medium">Saved outputs</h3>{/if}
  <FileVersions {files} />
  <div class="flex flex-wrap gap-2">
    <ButtonLink size="sm" href={cloneHref(saved.id) + "&inputs=" + index} icon="document-duplicate">
      Use as inputs
    </ButtonLink>
    {#if !result || !("path" in result)}
      <Button size="sm" icon="arrow-uturn-left" loading={pending} onclick={() => saved.restore(index)}>
        Restore files
      </Button>
    {/if}
  </div>
  {#if result && "path" in result}
    <div role="status" class="flex items-start gap-2">
      <p class="min-w-0 text-muted select-text">Restored in the primary workspace · <code>{result.path}</code></p>
      <CopyButton text={result.path} label="Copy restore path" />
    </div>
  {:else}
    <p class="text-pretty text-muted">
      Use these versions in a new run or restore them to a new directory in the primary workspace.
    </p>
  {/if}
  {#if result && "error" in result}<Alert tone="error">{result.error}</Alert>{/if}
</section>
