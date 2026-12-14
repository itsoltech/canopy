<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import type { Credential } from "@canopy/domain/pool-editor";

  let {
    field,
    stored,
    credentials = $bindable(),
    class: className,
  }: {
    field: Credential;
    stored: boolean;
    credentials: Record<string, string>;
    class?: ClassValue;
  } = $props();

  const optional = $derived(field.key === "sessionToken");
  const value = $derived(credentials[field.key]);
  const removing = $derived(optional && stored && value === "");
  const pasted = $derived(Boolean(value && /[\r\n]/.test(value)));

  const placeholder = $derived.by(() => {
    if (pasted) return "Value pasted";

    if (removing) return "Remove on save";

    if (stored) return "Saved";

    return field.multiline ? "Paste file contents" : "";
  });

  function update(next: string) {
    // A replacement CA changes which Docker endpoint can receive the client credentials.
    if (field.key === "caCertificate" && (stored || value) && next !== value) {
      delete credentials["clientCertificate"];
      delete credentials["clientKey"];
    }

    // Deleting a replacement keeps the saved value. Only the explicit checkbox sends an empty string.
    if (next) credentials[field.key] = next;
    else delete credentials[field.key];
  }

  function removeToken(checked: boolean) {
    if (checked) credentials[field.key] = "";
    else delete credentials[field.key];
  }

  // Password inputs strip line breaks. Keep pasted key material outside the input, including its final newline.
  function take(text: string | undefined, event: Event) {
    event.stopPropagation();

    if (!text || removing || (!pasted && !/[\r\n]/.test(text))) return;
    event.preventDefault();
    update(text);
  }
</script>

<div class={["grid min-w-0 content-start gap-2", className]}>
  <Field label={field.label} {optional}>
    <div class="flex min-w-0 items-center gap-1">
      <Input
        type="password"
        bind:value={() => (pasted ? "" : (value ?? "")), update}
        disabled={removing}
        {placeholder}
        onpaste={(event) => take(event.clipboardData?.getData("text/plain"), event)}
        ondrop={(event) => take(event.dataTransfer?.getData("text/plain"), event)}
        class="min-w-0 flex-1"
        autocomplete="new-password"
        autocorrect="off"
        autocapitalize="off"
        spellcheck={false}
        data-1p-ignore
        data-lpignore="true"
        data-bwignore
      />
      <IconButton
        icon="x-mark"
        label={`Clear new value for ${field.label}`}
        class={[!value && "invisible"]}
        disabled={!value}
        onclick={() => update("")}
      />
    </div>
  </Field>
  {#if optional && stored}
    <Checkbox name="removeSessionToken" label="Remove saved session token" bind:checked={() => removing, removeToken} />
  {/if}
</div>
