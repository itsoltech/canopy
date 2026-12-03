<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { provideField } from "#lib/shared/ui/field.ts";
  import FieldError from "#lib/shared/ui/FieldError.svelte";
  import { shake } from "#lib/shared/ui/motion.ts";

  /**
   * A settings row whose control is a form field: the label and hint on the left, a fixed-width control column
   * on the right (stacked on phones), so the rows of one card line up. The control picks up the id, description
   * and error from the field context; `invalid` lets a row mark only its second control (a manual port).
   */
  let {
    label,
    description,
    error,
    invalid = Boolean(error),
    class: className,
    children,
  }: {
    label: string;
    description?: string | undefined;
    error?: string | undefined;
    invalid?: boolean;
    class?: ClassValue;
    children: Snippet;
  } = $props();

  const id = $props.id();

  provideField({
    id,
    get describedBy() {
      return [description && `${id}-description`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
    },
    get invalid() {
      return invalid;
    },
  });
</script>

<div class={["settings-row flex flex-col items-stretch gap-3 px-4 py-3.5 sm:flex-row sm:items-start", className]}>
  <!-- The label's first line sits on the control's centre line. -->
  <div class="settings-row-copy min-w-0 flex-1 sm:pt-[calc((var(--settings-control-height,2.25rem)-1.5rem)/2)]">
    <label for={id} class="block text-base/6 font-medium text-zinc-950 sm:text-sm/6 dark:text-white">{label}</label>
    {#if description}<p id="{id}-description" class="text-sm/5 text-pretty text-zinc-500 dark:text-zinc-400">
        {description}
      </p>{/if}
  </div>
  <div class="settings-row-control grid w-full min-w-0 shrink-0 gap-1.5 sm:w-72" {@attach shake(error)}>
    {@render children()}<FieldError id="{id}-error" message={error} />
  </div>
</div>
