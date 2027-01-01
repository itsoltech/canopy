<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { safeFailureDetail } from "@canopy/domain";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";

  let {
    message,
    source,
    code,
    class: className,
  }: {
    message: string;
    source: string;
    code: string;
    class?: ClassValue;
  } = $props();

  const details = $derived(
    safeFailureDetail([source && `Source: ${source}`, code && `Code: ${code}`, message].filter(Boolean).join("\n")),
  );
</script>

<div class={["flex min-w-0 items-start gap-2", className]}>
  <pre class="min-w-0 flex-1 font-mono wrap-anywhere whitespace-pre-wrap select-text">{details}</pre>
  <CopyButton text={details} label="Copy error details" />
</div>
