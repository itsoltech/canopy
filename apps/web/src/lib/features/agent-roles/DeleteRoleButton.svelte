<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { HttpError } from "#lib/shared/http.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import { deleteAgentRole } from "./api.ts";
  import { roleName } from "./roles.ts";

  let {
    projectId,
    role,
    disabled,
    onconflict,
    ondeleted,
  }: {
    projectId: string;
    role: ui.ProjectAgentRole;
    disabled: boolean;
    onconflict: () => void;
    ondeleted: () => void;
  } = $props();

  let open = $state(false);
  let busy = $state(false);
  let failure = $state("");

  async function remove() {
    if (busy) return;
    busy = true;
    failure = "";

    try {
      await deleteAgentRole(projectId, role);
      open = false;
      ondeleted();
    } catch (cause) {
      if (cause instanceof HttpError && cause.status === 409) {
        failure = "This role changed since you opened it. Reopen it to review the latest version.";
        onconflict();
      } else failure = "Could not delete the role. Check your connection and try again.";
    } finally {
      busy = false;
    }
  }
</script>

<Button
  variant="ghost"
  icon="trash"
  class="sm:mr-auto"
  {disabled}
  onclick={() => {
    failure = "";
    open = true;
  }}
>
  Delete role
</Button>
<Dialog bind:open dismissible={!busy} title="Delete {roleName(role)}?">
  <p class="text-base/6 text-pretty text-muted sm:text-sm/6">
    New threads and subagents in this project will no longer be able to use this role. Existing threads keep it.
  </p>
  {#if failure}<Alert tone="error">{failure}</Alert>{/if}
  {#snippet footer()}
    <DialogActions>
      <Button data-autofocus disabled={busy} onclick={() => (open = false)}>Cancel</Button>
      <Button variant="danger" loading={busy} onclick={() => void remove()}>Delete role</Button>
    </DialogActions>
  {/snippet}
</Dialog>
