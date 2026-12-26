<script lang="ts" generics="T extends string">
  import type { ClassValue } from "svelte/elements";
  import Field from "#lib/shared/ui/Field.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import type { SelectOption } from "#lib/shared/ui/listbox.ts";

  let {
    label,
    "data-guide": guide,
    value,
    options,
    placeholder,
    onchange,
    class: className,
  }: {
    label: string;
    "data-guide"?: string | undefined;
    value: T;
    options: readonly (SelectOption & { value: T })[];
    placeholder?: string;
    onchange: (next: T) => void;
    class?: ClassValue;
  } = $props();

  function choose(id: string) {
    const option = options.find((item) => item.value === id);

    if (option) onchange(option.value);
  }
</script>

<Field {label} class={["min-w-0", className]}>
  <Select
    data-guide={guide}
    aria-label={label}
    {value}
    {options}
    disabled={!options.length}
    placeholder={placeholder ?? "Choose"}
    onchange={choose}
  />
</Field>
