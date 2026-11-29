<script lang="ts">
  import { advisorCopy } from "@canopy/ui/advisor";
  import Switch from "#lib/shared/ui/Switch.svelte";

  /** The advisor's automatic review switch, with what each review sends. */
  let {
    checked,
    disabled = false,
    onchange,
  }: { checked: boolean; disabled?: boolean; onchange: (checked: boolean) => void } = $props();
</script>

<div class="flex items-start justify-between gap-3">
  <span class="grid min-w-0 gap-0.5">
    <span class="text-base/6 font-medium text-zinc-950 sm:text-sm/5 dark:text-white">{advisorCopy.review}</span>
    <span class="text-sm/5 text-zinc-500 sm:text-xs/4 dark:text-zinc-400">{advisorCopy.reviewHint}</span>
  </span>
  <Switch name="advisorReviewSwitch" label={advisorCopy.review} {checked} {disabled} {onchange} class="mt-0.5" />
</div>
