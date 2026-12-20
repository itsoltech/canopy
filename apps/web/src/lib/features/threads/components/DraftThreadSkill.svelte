<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import { sendMessage } from "../api.ts";
  import { useThreadDirectory } from "../thread-directory.ts";
  import { skillRequest } from "../thread-skill.ts";

  let { answerId, class: className }: { answerId: string; class?: ClassValue } = $props();

  const directory = useThreadDirectory();
  const available = $derived(directory.canReply?.(answerId) && !directory.replySuggestions?.sending);
  let open = $state(false);
  let focus = $state("");
  let sending = $state(false);
  let failed = $state(false);
  const requestId = crypto.randomUUID();

  async function send() {
    if (!available || sending) return;
    const threadId = directory.currentId;
    const message = focus.trim() ? `${skillRequest}\n\nFocus on ${focus.trim()}` : skillRequest;
    sending = true;

    try {
      const response = await sendMessage(
        threadId,
        message,
        requestId,
        { permissionMode: "READ_ONLY" },
        "queue",
        [],
        [],
        [],
        undefined,
        { signal: AbortSignal.timeout(45_000) },
      );

      if (directory.currentId === threadId) directory.messageSent?.(response);
      open = false;
    } catch {
      failed = true;
    } finally {
      sending = false;
    }
  }
</script>

{#if available || open}
  <Button size="sm" variant="ghost" icon="sparkles" class={className} onclick={() => (open = true)}>Draft skill</Button>
{/if}

<Dialog
  bind:open
  title="Draft a skill from this thread"
  dismissible={!sending}
  description="Ask this agent to turn your work into reusable instructions. Choose Review skill under the reply to edit it before saving."
>
  <div class="grid gap-4">
    <Field label="What to cover" optional>
      <Input bind:value={focus} disabled={sending || failed} placeholder="Checking invoices" />
    </Field>
    {#if failed}
      <Alert tone="error">Couldn’t confirm delivery. Check the thread before retrying.</Alert>
    {:else if !available && !sending}
      <Alert>The thread changed. Close this dialog and check the latest reply.</Alert>
    {:else}
      <p class="text-base/6 text-pretty text-muted sm:text-sm/6">
        This sends a new message in this thread with read-only permissions.
      </p>
    {/if}
    <DialogActions>
      <Button disabled={sending} onclick={() => (open = false)}>Cancel</Button>
      <Button variant="primary" loading={sending} disabled={!available} onclick={send}
        >{failed ? "Retry" : "Ask agent"}</Button
      >
    </DialogActions>
  </div>
</Dialog>
