<script lang="ts">
  import type { ApprovalView } from "@canopy/domain/bot-chat";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import type { ApprovalAnswer } from "./ApprovalCard.svelte";

  let {
    botName,
    rule,
    busy,
    onanswer,
    class: className,
  }: {
    botName: string | undefined;
    rule: ApprovalView["allowedByRule"];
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
    {#if rule}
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

{#if rule}
  <Dialog bind:open={confirming} title="Always allow desktop access?" stickyHeader>
    <div class="grid gap-3 text-base/6 text-pretty sm:text-sm/6">
      <p>The agent can see other windows and use accounts you’re signed in to.</p>
      <p>
        {#if botName}“<bdi>{botName}</bdi>”{:else}This bot{/if}
        can start future tasks <bdi>{rule.label}</bdi> without asking.
      </p>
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
            onanswer({ approve: true, ruleOptionId: rule.id });
          }}>Always allow</Button
        >
      </DialogActions>
    {/snippet}
  </Dialog>
{/if}
