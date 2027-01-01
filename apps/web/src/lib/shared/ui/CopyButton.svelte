<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Button from "./Button.svelte";
  import IconButton from "./IconButton.svelte";
  import { toast } from "./toast.svelte.ts";
  import { useClipboard } from "./clipboard-context.ts";

  /** Copies `text` to the clipboard; for a moment the icon turns into a check and the label says so. */
  let {
    text,
    label = "Copy",
    showLabel = false,
    class: className,
  }: {
    text: string;
    label?: string;
    showLabel?: boolean;
    class?: ClassValue;
  } = $props();

  let copied = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const writeText = useClipboard();

  async function copy() {
    try {
      await writeText(text);
    } catch {
      toast("Could not copy. Check clipboard access, then try again.", { tone: "error" });

      return;
    }

    copied = true;
    clearTimeout(timer);
    timer = setTimeout(() => (copied = false), 1500);
  }

  $effect(() => () => clearTimeout(timer));
</script>

{#if showLabel}
  <Button size="sm" variant="ghost" class={className} onclick={copy}>
    <span class="grid justify-items-center *:col-start-1 *:row-start-1">
      <span class:invisible={copied}>{label}</span>
      <span class:invisible={!copied}>Copied</span>
    </span>
  </Button>
{:else}
  <IconButton
    icon={copied ? "copied" : "copy"}
    label={copied ? "Copied" : label}
    size="sm"
    class={className}
    onclick={copy}
  />
{/if}
<span class="sr-only" aria-live="polite">{copied ? "Copied" : ""}</span>
