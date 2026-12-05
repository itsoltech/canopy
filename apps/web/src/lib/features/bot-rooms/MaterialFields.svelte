<script lang="ts">
  import { parseObject } from "#lib/shared/json.ts";
  import { humanizeKey } from "@canopy/domain/humanize";

  let { json }: { json: string } = $props();
</script>

<dl class="grid gap-1">
  {#each Object.entries(parseObject(json)) as [field, value] (field)}
    <div class="grid gap-x-3 sm:grid-cols-[8rem_1fr]">
      <dt class="text-muted">{humanizeKey(field)}</dt>
      <dd class="wrap-anywhere whitespace-pre-wrap">{value === null ? "Unavailable" : String(value)}</dd>
    </div>
  {/each}
</dl>
