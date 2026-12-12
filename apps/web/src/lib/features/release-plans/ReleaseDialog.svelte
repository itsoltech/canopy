<script lang="ts">
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import type { MessageInitShape } from "@bufbuild/protobuf";
  import type { ui } from "@canopy/contracts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import ConditionFields from "./ConditionFields.svelte";
  import type { DialogAction, ReleaseBoard } from "./board.svelte.ts";

  let { action, board, class: className }: { action: DialogAction; board: ReleaseBoard; class?: ClassValue } = $props();
  let open = $state(true);
  let name = $state(untrack(() => (action.kind === "rename" ? action.plan.name : "")));
  let value = $state.raw<MessageInitShape<typeof ui.SaveReleaseConditionSchema>>();
  const destructive = $derived(action.kind === "delete" || action.kind === "remove");
  const changed = $derived(action.kind !== "create" && action.plan.revision !== board.plan?.revision);

  const title = $derived(
    {
      create: "Create release",
      rename: "Rename release",
      edit: action.kind === "edit" && action.condition ? "Edit condition" : "Add condition",
      confirm: "Confirm readiness",
      remove: "Remove condition",
      delete: "Delete release",
    }[action.kind],
  );

  const invalid = $derived.by(() => {
    if (changed) return true;

    if (action.kind === "create" || action.kind === "rename") return !name.trim();

    if (action.kind === "edit") return !value;

    if (action.kind === "confirm") return !board.plan?.canConfirm;

    return false;
  });

  async function submit(event: SubmitEvent) {
    event.preventDefault();

    if (invalid || board.saving) return;
    let saved = false;

    switch (action.kind) {
      case "create":
        saved = await board.change({ case: "create", value: name });
        break;
      case "rename":
        saved = await board.change({ case: "rename", value: name }, action.plan);
        break;
      case "edit":
        if (value) saved = await board.change({ case: "saveCondition", value }, action.plan);
        break;
      case "remove":
        saved = await board.change({ case: "removeCondition", value: action.condition.id }, action.plan);
        break;
      case "delete":
        saved = await board.change({ case: "delete", value: {} }, action.plan);
        break;
      case "confirm":
        saved = await board.change({ case: "confirm", value: {} }, action.plan);
        break;
    }

    if (saved) open = false;
  }
</script>

<Dialog bind:open {title} class={className} dismissible={!board.saving} onexited={() => (board.dialog = undefined)}>
  <form class="grid min-w-0 grid-cols-1 gap-5 text-base/6 wrap-anywhere sm:text-sm/6" onsubmit={submit}>
    {#if action.kind === "create" || action.kind === "rename"}
      <Field label="Release name"><Input bind:value={name} name="name" maxlength={120} required data-autofocus /></Field
      >
    {:else if action.kind === "edit"}
      <ConditionFields condition={action.condition} bind:value />
    {:else if action.kind === "confirm"}
      <p>Mark “{action.plan.name}” as ready? Canopy records your decision without publishing anything.</p>
    {:else if action.kind === "delete"}
      <p>Permanently delete “{action.plan.name}” and its conditions? The threads and their answers stay in Canopy.</p>
    {:else if action.kind === "remove"}
      <p>Remove “{action.condition.requirement}” from this release? The thread stays in Canopy.</p>
    {/if}
    {#if open && !board.saving && (changed || (action.kind === "confirm" && invalid))}
      <Alert tone="warning">This release changed. Close this dialog and review the conditions.</Alert>
    {:else if board.dialogError}<Alert tone="error">{board.dialogError}</Alert>{/if}
    <DialogActions>
      <Button variant="ghost" disabled={board.saving} onclick={() => (open = false)}>Cancel</Button>
      <Button type="submit" variant={destructive ? "danger" : "primary"} loading={board.saving} disabled={invalid}>
        {action.kind === "edit" && action.condition ? "Save changes" : title}
      </Button>
    </DialogActions>
  </form>
</Dialog>
