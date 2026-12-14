<script lang="ts">
  import { tick } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import type { Trigger } from "@canopy/domain/automations";
  import FieldError from "#lib/shared/ui/FieldError.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import { fieldsFor, templateVariables } from "@canopy/domain/automation-choices";

  let {
    value,
    trigger,
    title = false,
    required = false,
    onchange,
    class: className,
  }: {
    value: string;
    trigger: Trigger;
    title?: boolean;
    required?: boolean;
    onchange: (value: string) => void;
    class?: ClassValue;
  } = $props();

  const id = $props.id();
  const label = $derived(title ? "Thread title" : "Message");
  const variables = $derived(fieldsFor(trigger));

  const missing = $derived(
    templateVariables(value).find(({ field }) => !variables.some(({ value }) => value === field))?.token,
  );

  const maxlength = $derived(title ? 200 : 16_000);
  let error = $state("");

  async function insert(token: string) {
    const control = document.getElementById(id);

    if (!(control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement)) return;
    const start = control.selectionStart ?? value.length;
    const end = control.selectionEnd ?? start;

    if (value.length - (end - start) + token.length > maxlength) {
      error = "This variable won’t fit. Shorten the text first.";

      return;
    }

    error = "";
    onchange(value.slice(0, start) + token + value.slice(end));
    await tick();
    control.focus();
    control.setSelectionRange(start + token.length, start + token.length);
  }

  function edit(event: Event & { currentTarget: HTMLInputElement | HTMLTextAreaElement }) {
    error = "";
    onchange(event.currentTarget.value);
  }
</script>

<div class={["grid min-w-0 gap-1.5", className]}>
  <div class="flex flex-wrap items-center justify-between gap-x-2">
    <label for={id} class="text-base/6 font-medium text-zinc-950 sm:text-sm/6 dark:text-white">{label}</label>
    <DropdownMenu label="Insert variable" placement="bottom-end" sheet class="w-60">
      {#snippet trigger(props)}
        <Button
          {...props}
          variant="text"
          size="xs"
          aria-label={title ? "Insert variable in title" : "Insert variable in message"}>Insert variable</Button
        >
      {/snippet}
      {#each variables as field (field.value)}
        {@const token = "{{" + field.value + "}}"}
        <MenuItem onselect={() => void insert(token)}>
          <span class="flex items-center justify-between gap-2">
            {field.label}<code class="text-zinc-500 dark:text-zinc-400">{token}</code>
          </span>
        </MenuItem>
      {/each}
    </DropdownMenu>
  </div>
  {#if title}
    <Input {id} {value} {maxlength} {required} placeholder={required ? undefined : "Optional"} oninput={edit} />
  {:else}
    <Textarea {id} {value} {maxlength} rows={5} required oninput={edit} />
  {/if}
  <FieldError message={error || undefined} />
  {#if missing}
    <p class="text-sm/5 wrap-anywhere text-muted">
      This trigger leaves <code>{missing}</code> empty. Replace it or change the trigger.
    </p>
  {/if}
</div>
