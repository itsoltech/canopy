<script lang="ts">
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
</script>

<Checkbox
  name="include-autoresearch"
  label="Include research threads"
  bind:checked={
    () => devicePreferences.view.includeAutoresearch,
    (includeAutoresearch) => devicePreferences.setView({ includeAutoresearch })
  }
  class="min-w-0 items-center"
/>
