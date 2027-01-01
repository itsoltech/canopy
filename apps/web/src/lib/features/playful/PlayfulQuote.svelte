<script lang="ts">
  import { quoteIcons } from "@canopy/client-state/playful";
  import Icon from "#lib/shared/ui/Icon.svelte";

  let { kind, text, wrap = false }: { kind: keyof typeof quoteIcons; text: string; wrap?: boolean } = $props();
</script>

<span class={["flex min-w-0 items-center gap-1 text-muted", wrap ? "min-h-5 text-xs/3.5" : "text-xs/4"]}>
  <Icon name={quoteIcons[kind]} size="sm" tone="inherit" />
  <span class={wrap ? "line-clamp-2 text-balance italic" : "truncate italic"}>“{text}”</span>
</span>
