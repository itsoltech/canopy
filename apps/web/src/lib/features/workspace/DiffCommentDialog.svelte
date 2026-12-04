<script lang="ts">
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import { diffLineLabel, type DiffCommentContext } from "./diff-comment.ts";

  let {
    open = $bindable(false),
    context,
    onsave,
    onexited,
  }: {
    open?: boolean;
    context: DiffCommentContext | undefined;
    onsave: (text: string) => string;
    onexited: () => void;
  } = $props();

  let text = $state("");
  let error = $state("");
  const id = $props.id();

  $effect(() => {
    if (open) {
      text = "";
      error = "";
    }
  });
</script>

<Dialog bind:open title="Add comment" size="lg" {onexited}>
  {#if context}
    <div class="space-y-2">
      <p class="text-base font-medium wrap-anywhere select-text sm:text-sm">{context.path}</p>
      <p class="text-sm text-muted sm:text-xs">{diffLineLabel(context)}</p>
      <pre
        class="max-h-32 overflow-auto rounded-md bg-zinc-950/4 px-3 py-2 font-mono text-sm wrap-anywhere whitespace-pre-wrap select-text dark:bg-white/5">{context.source}</pre>
      {#if error}<Alert tone="warning">{error}</Alert>{/if}
      <label for={id} class="sr-only">Comment</label>
      <Textarea {id} rows={3} maxlength={4000} data-autofocus bind:value={text} />
    </div>
  {/if}
  {#snippet footer()}
    <div class="flex flex-wrap justify-end gap-2">
      <Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
      <Button variant="primary" disabled={!text.trim()} onclick={() => (error = onsave(text))}>Add comment</Button>
    </div>
  {/snippet}
</Dialog>
