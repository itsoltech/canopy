<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";

  /** Link to the message a reply, or work in progress, belongs to. The timeline resolves the fragment. */
  let { entryId, label, class: className }: { entryId: string; label: string; class?: ClassValue } = $props();
</script>

<a
  href={"#entry-" + entryId}
  data-sveltekit-reload
  class={[
    "inline-flex max-w-full items-center gap-1.5 rounded px-3 text-xs text-muted focus-ring hover:underline",
    className,
  ]}
>
  <Icon name="arrow-uturn-left" class="size-3.5 shrink-0" />
  <span class="truncate">{label}</span>
</a>
