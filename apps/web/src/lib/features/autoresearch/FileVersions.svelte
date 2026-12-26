<script lang="ts">
  import type { ResearchAsset } from "@canopy/domain/autoresearch";
  import type { ClassValue } from "svelte/elements";
  import { researchFileSize } from "@canopy/ui/autoresearch-plans";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";

  let { files, class: className }: { files: readonly ResearchAsset[]; class?: ClassValue } = $props();
</script>

<ul role="list" class={["min-w-0 divide-y divide-divider text-sm/5 wrap-anywhere tabular-nums", className]}>
  {#each files as file (file.path)}
    <li class="flex items-start gap-2 py-1.5">
      <Disclosure class="min-w-0 flex-1" summaryClass="py-1 hover:bg-hover">
        {#snippet summary()}
          <span class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <code class="min-w-0 font-medium">{file.path}</code>
            <span class="text-muted"
              >{researchFileSize(file.bytes)} · SHA-256 <code>{file.digest.slice(0, 12)}</code></span
            >
          </span>
        {/snippet}
        <p class="pl-6 text-muted select-text">{file.bytes.toLocaleString()} {file.bytes === 1 ? "byte" : "bytes"}</p>
        <p class="pl-6 font-mono text-xs/5 break-all select-text">{file.digest}</p>
      </Disclosure>
      <CopyButton text={file.digest} label={`Copy SHA-256 for “${file.path}”`} />
    </li>
  {/each}
</ul>
