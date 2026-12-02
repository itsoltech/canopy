<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";

  let {
    url = $bindable(),
    disabled,
    fetching,
    error,
    onimport,
    class: className,
  }: {
    url: string;
    disabled: boolean;
    fetching: boolean;
    error: string;
    onimport: (url: string) => void;
    class?: ClassValue;
  } = $props();
</script>

<form
  class={["settings-row grid min-w-0 gap-3 px-4 py-3.5", className]}
  onsubmit={(event) => {
    event.preventDefault();
    if (!disabled && url.trim()) onimport(url.trim());
  }}
>
  <div class="grid min-w-0 items-end gap-3 @min-[28rem]/settings-content:grid-cols-[minmax(0,1fr)_auto]">
    <Field label="Repository URL">
      <Input
        name="repository"
        inputmode="url"
        autocapitalize="off"
        autocomplete="off"
        spellcheck={false}
        required
        {disabled}
        bind:value={url}
      />
    </Field>
    <div>
      <Button
        type="submit"
        variant="primary"
        icon="arrow-down-tray"
        loading={fetching}
        disabled={disabled || !url.trim()}
      >
        Review plugin
      </Button>
    </div>
  </div>
  <span role="status" class="sr-only">{fetching ? "Fetching plugin from the repository…" : ""}</span>
  {#if error}<Alert tone="error">{error}</Alert>{/if}
</form>
