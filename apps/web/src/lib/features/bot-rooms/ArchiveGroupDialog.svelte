<script lang="ts">
  import { onDestroy } from "svelte";
  import type { ui } from "@canopy/contracts";
  import { HttpError } from "#lib/shared/http.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import { controlRoom, retryKey } from "./api.ts";

  let open = $state(false);
  let room = $state.raw<ui.BotRoom>();
  let busy = $state(false);
  let stale = $state(false);
  let error = $state("");
  let key = retryKey();
  let settle: ((archived: boolean) => void) | undefined;

  export function confirm(target: ui.BotRoom): Promise<boolean> {
    if (settle || target.archived) return Promise.resolve(false);
    room = target;
    key = retryKey();
    stale = false;
    error = "";
    const result = Promise.withResolvers<boolean>();
    settle = result.resolve;
    open = true;

    return result.promise;
  }

  function finish(archived: boolean) {
    settle?.(archived);
    settle = undefined;
  }

  onDestroy(() => finish(false));

  async function archive() {
    if (!room || busy || stale) return;
    busy = true;
    error = "";

    try {
      await controlRoom(room, { action: "archive" }, key);
      open = false;
      finish(true);
    } catch (cause) {
      stale = cause instanceof HttpError && [400, 409].includes(cause.status);
      error = stale
        ? "This group has changed. Close this dialog and review the group before trying again."
        : "Could not archive this group. Try again.";

      if (stale) window.dispatchEvent(new Event("bot-rooms-changed"));
    } finally {
      busy = false;
    }
  }
</script>

<Dialog
  bind:open
  title="Archive group"
  description={room && `Canopy moves “${room.name}” to Archived chats.`}
  dismissible={!busy}
  onexited={() => finish(false)}
>
  <div class="grid gap-4">
    <p class="text-sm">Current work stops. You can still read the group’s history.</p>
    {#if error}<Alert tone="error">{error}</Alert>{/if}
    <DialogActions>
      <Button data-autofocus disabled={busy} onclick={() => (open = false)}>Cancel</Button>
      <Button variant="danger" disabled={stale} loading={busy} onclick={archive}>Archive group</Button>
    </DialogActions>
  </div>
</Dialog>
