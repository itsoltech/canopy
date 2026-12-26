<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Popover from "#lib/shared/ui/Popover.svelte";

  let {
    first,
    last,
    from,
    to,
    show,
    class: className,
  }: {
    first: number;
    last: number;
    from: number;
    to: number;
    show: (start: number, count: number) => void;
    class?: ClassValue;
  } = $props();

  let open = $state(false);
  let start = $state(0);
  let end = $state(0);
  let error = $state("");

  function change(value: boolean) {
    if (value) {
      start = from;
      end = to;
      error = "";
    }

    open = value;
  }

  function apply(event: SubmitEvent) {
    event.preventDefault();

    if (!Number.isInteger(start) || !Number.isInteger(end) || start < first || end > last || start > end) {
      error = `Enter rounds from ${first.toLocaleString()} to ${last.toLocaleString()} in order.`;

      return;
    }

    show(start, end - start + 1);
    open = false;
  }
</script>

<Popover
  bind:open={() => open, change}
  label="Chart range"
  sheet
  placement="bottom-end"
  class={["w-72 max-w-full", className]}
>
  {#snippet trigger(props)}
    <Button {...props} size="sm" variant="ghost">Set range</Button>
  {/snippet}
  <form class="grid min-w-0 grid-cols-2 items-start gap-2 p-3" onsubmit={apply} novalidate>
    <Field label="First round">
      <Input type="number" inputmode="numeric" name="firstRound" steppers={false} bind:value={start} data-autofocus />
    </Field>
    <Field label="Last round">
      <Input type="number" inputmode="numeric" name="lastRound" steppers={false} bind:value={end} />
    </Field>
    {#if error}<p role="alert" class="col-span-full text-sm/5 text-rose-700 dark:text-rose-400">{error}</p>{/if}
    <div class="col-span-full flex justify-end">
      <Button type="submit" size="sm" variant="primary">Show range</Button>
    </div>
  </form>
</Popover>
