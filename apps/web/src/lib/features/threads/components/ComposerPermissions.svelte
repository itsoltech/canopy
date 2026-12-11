<script lang="ts">
  import type { ComposerPermissionsState } from "./composer-permissions.svelte.ts";
  import PermissionPicker from "./PermissionPicker.svelte";

  let {
    state,
    disabled = false,
    compact = false,
    onconfirmfullaccess,
    onmanage,
  }: {
    state: ComposerPermissionsState;
    disabled?: boolean;
    compact?: boolean;
    onconfirmfullaccess: () => void;
    onmanage?: (() => void) | undefined;
  } = $props();
</script>

<PermissionPicker
  {compact}
  value={state.value}
  provider={state.provider}
  fullAuto={state.fullAuto}
  onselect={(mode) => {
    if (!disabled) void state.select(mode);
  }}
  disabled={disabled || state.locked}
  fixed={Boolean(state.sandboxProfile)}
  sandboxProfileName={state.sandboxProfile?.name}
  {onmanage}
  scope={state.scope}
  nextTurnMode={state.nextTurnMode}
  confirmFullAccess={state.confirmFullAccess}
  {onconfirmfullaccess}
  explanation={state.explanation}
/>
