<script lang="ts">
  import { goto } from "$app/navigation";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import { toast } from "#lib/shared/ui/toast.svelte.ts";
  import { hasCredentials, type ReuseDraft } from "../reuse-message.ts";
  import { saveTemplate } from "../saved-templates.ts";
  import ReviewInstructions from "./ReviewInstructions.svelte";

  let { draft, onclose }: { draft: ReuseDraft; onclose: () => void } = $props();
  let name = $state("");
  let failed = $state(false);
  const nameError = $derived(hasCredentials(name) ? "Remove credentials from the name." : undefined);

  function save(message: string) {
    try {
      saveTemplate(draft.scope, name, message);
    } catch {
      failed = true;

      return false;
    }

    toast("Template saved", {
      action: { label: "View templates", run: () => void goto("/explore#saved-templates") },
    });

    return true;
  }
</script>

<ReviewInstructions {draft} {onclose} onuse={save} disabled={!name.trim() || !!nameError}>
  <Field label="Template name" error={nameError}>
    <Input bind:value={name} data-autofocus maxlength={100} required placeholder="Weekly project update" />
  </Field>
  {#if failed}
    <Alert tone="error">Could not save this template. Allow local storage or free up space, then try again.</Alert>
  {/if}
</ReviewInstructions>
