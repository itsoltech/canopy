<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { forkFrom, forking } from "../fork.svelte.ts";
  import { useThreadDirectory } from "../thread-directory.ts";

  /** "Fork from here": a new thread with the visible history up to and including `turnId`. */
  let { turnId, class: className }: { turnId: string; class?: ClassValue } = $props();
  const directory = useThreadDirectory();
  const busy = $derived(forking.has(turnId));
</script>

<IconButton
  icon="git-fork"
  size="sm"
  label={busy ? "Forking…" : "Fork from here"}
  loading={busy}
  class={className}
  onclick={() => forkFrom(directory, turnId)}
/>
