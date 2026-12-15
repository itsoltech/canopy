<script lang="ts">
  import { permissionLabel } from "../labels.ts";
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

  const threadMode = $derived(state.claudeDefault);
</script>

<div class={threadMode ? "grid max-w-full min-w-0 justify-items-end gap-0.5" : "contents"}>
  {#if threadMode}
    <span class="text-right text-xs/4 wrap-anywhere text-muted">
      Thread default · <span class="font-medium text-ink">{permissionLabel(threadMode)}</span>
    </span>
  {/if}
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
</div>
