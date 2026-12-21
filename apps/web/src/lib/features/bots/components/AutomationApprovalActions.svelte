<script lang="ts">
  import type { AutomationAccess } from "../automation-access.ts";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import type { ApprovalAnswer } from "./ApprovalCard.svelte";

  let {
    botName,
    access,
    busy,
    onanswer,
    class: className,
  }: {
    botName: string | undefined;
    access: AutomationAccess | undefined;
    busy: boolean;
    onanswer: (answer: ApprovalAnswer) => void;
    class?: ClassValue;
  } = $props();

  let confirming = $state(false);
</script>

<div class={["@container", className]}>
  <div class="flex flex-wrap items-center justify-end gap-x-2 gap-y-4" aria-busy={busy}>
    <span class="flex size-4 shrink-0"
      >{#if busy}<Spinner />{/if}</span
    >
    <Button size="sm" disabled={busy} onclick={() => onanswer({ approve: false })}>Deny</Button>
    <Button size="sm" variant="primary" disabled={busy} onclick={() => onanswer({ approve: true })}>Allow once</Button>
    {#if access}
      <Button
        size="sm"
        variant="ghost"
        aria-haspopup="dialog"
        class="@max-[21rem]:w-full"
        disabled={busy}
        onclick={() => (confirming = true)}>Always allow</Button
      >
    {/if}
  </div>
</div>

{#if access}
  <Dialog bind:open={confirming} title={access.confirmation} stickyHeader>
    <div class="grid gap-3 text-base/6 text-pretty wrap-anywhere sm:text-sm/6">
      <p>
        {#if botName}“<bdi>{botName}</bdi>”{:else}This bot{/if}
        can handle this task and future tasks <bdi>{access.rule.label}</bdi> without asking.
      </p>
      <p>{access.warning}</p>
      <p>To turn this off, choose Edit bot → Allowed actions → Remove rule.</p>
    </div>
    {#snippet footer()}
      <DialogActions>
        <Button data-autofocus onclick={() => (confirming = false)}>Cancel</Button>
        <Button
          variant="danger"
          disabled={busy}
          onclick={() => {
            confirming = false;
            onanswer({ approve: true, ruleOptionId: access.rule.id });
          }}>Always allow</Button
        >
      </DialogActions>
    {/snippet}
  </Dialog>
{/if}
