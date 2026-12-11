<script lang="ts">
  import type { NewThreadPermissions } from "../new-thread-permissions.svelte.ts";
  import PermissionPicker from "./PermissionPicker.svelte";
  import SandboxProfileMenu from "./SandboxProfileMenu.svelte";

  let {
    permissions,
    disabled,
    compact = false,
  }: { permissions: NewThreadPermissions; disabled: boolean; compact?: boolean } = $props();
</script>

<PermissionPicker
  {compact}
  provider={permissions.provider}
  value={permissions.mode}
  fullAuto={permissions.fullAuto}
  {disabled}
  sandboxProfileName={permissions.sandboxProfile?.name}
  onselect={permissions.pickPermissions}
>
  {#snippet sandboxProfiles()}
    <SandboxProfileMenu
      options={permissions.sandboxPicker.options}
      value={permissions.sandboxPicker.value}
      onselect={permissions.pickSandboxProfile}
    />
  {/snippet}
</PermissionPicker>
