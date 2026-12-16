<script lang="ts">
  import type { DesktopSessionDefaults } from "@canopy/contracts";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";

  let { value = $bindable() }: { value: DesktopSessionDefaults } = $props();
</script>

<Field
  label="Default app"
  description="Used when no app or window is selected. Screen size follows the app or display."
>
  <Input bind:value={value.app} maxlength={200} placeholder="Safari" />
</Field>
