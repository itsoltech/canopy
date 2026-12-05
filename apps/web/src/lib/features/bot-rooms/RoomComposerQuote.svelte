<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import Field from "#lib/shared/ui/Field.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import { rise } from "#lib/shared/ui/motion.ts";

  let {
    quote,
    author,
    answer,
    answerAvailable,
    excerpt,
    audience,
    value = $bindable(""),
    onremove,
  }: {
    quote: ui.BotRoomEntry;
    author: string;
    answer: boolean;
    answerAvailable: boolean;
    excerpt: boolean;
    audience: string;
    value?: string;
    onremove: () => void;
  } = $props();
</script>

<div in:rise class="flex min-w-0 items-start gap-2 rounded-xl border border-divider bg-surface px-3 py-2">
  <div class="min-w-0 flex-1 text-sm">
    {#if excerpt}
      <Field label="Excerpt" description={`Sharing with ${audience || "the current group"}.`}>
        <Textarea bind:value rows={2} maxlength={32000} />
      </Field>
    {:else}
      <p class="font-medium">
        {answer ? (answerAvailable ? "Answer question" : "This question is closed") : "Reply to " + author}
      </p>
      <blockquote class="line-clamp-2 wrap-anywhere text-muted">{quote.text}</blockquote>
    {/if}
  </div>
  <IconButton icon="x-mark" size="sm" label="Remove quote" onclick={onremove} />
</div>
