<script lang="ts">
  import { untrack, type Snippet } from "svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import { instructionLimit, messageProblem, type ReuseDraft } from "../reuse-message.ts";

  let {
    draft,
    disabled = false,
    onuse,
    onclose,
    children,
  }: {
    draft: ReuseDraft;
    disabled?: boolean;
    onuse: (message: string) => boolean;
    onclose: () => void;
    children?: Snippet;
  } = $props();

  const destinations = {
    template: {
      title: "Save as template",
      description: "Find this template in Explore Canopy on this device only.",
      action: "Save template",
    },
    schedule: {
      title: "Review scheduled message",
      description: "Set the time and frequency next.",
      action: "Open schedule",
    },
    bot: {
      title: "Review bot instructions",
      description: "The bot follows these instructions for future tasks.",
      action: "Open bot setup",
    },
    automation: {
      title: "Review workflow message",
      description: "The workflow starts paused and targets this thread.",
      action: "Open workflow",
    },
  };

  const destination = $derived(destinations[draft.target]);
  let open = $state(true);
  let combine = $state(untrack(() => draft.combine));

  // Keep edits to each choice separate. Build the combined text only after an explicit selection.
  let single = $state(untrack(() => draft.current));
  let combined = $state<string>();
  const message = $derived(combine ? (combined ?? [...draft.earlier, single].join("\n\n")) : single);
  const error = $derived(messageProblem(message, instructionLimit(draft.target)));
  const ready = $derived(!disabled && !error && message.trim());

  function submit(event: SubmitEvent) {
    event.preventDefault();

    if (open && ready && onuse(message.trim())) open = false;
  }
</script>

<Dialog bind:open title={destination.title} description={destination.description} onexited={onclose}>
  <form class="grid min-w-0 gap-4" onsubmit={submit}>
    {@render children?.()}
    {#if draft.earlier.length}
      <Checkbox
        name="combine"
        label="Include earlier messages"
        bind:checked={combine}
        description={`Combine ${(draft.earlier.length + 1).toLocaleString()} of your messages up to this reply.${draft.partial ? " Older messages may be missing." : ""}`}
      />
    {/if}
    <Field
      label={combine || draft.target === "bot" ? "Instructions" : "Message"}
      {error}
      description="Remove private details before continuing."
    >
      <Textarea
        value={message}
        rows={draft.earlier.length ? 8 : 6}
        data-autofocus={draft.target === "template" ? undefined : true}
        required
        oninput={(event) => {
          if (combine) combined = event.currentTarget.value;
          else single = event.currentTarget.value;
        }}
      />
    </Field>
    <DialogActions>
      <Button onclick={() => (open = false)}>Cancel</Button>
      <Button type="submit" disabled={!ready} variant="primary">{destination.action}</Button>
    </DialogActions>
  </form>
</Dialog>
