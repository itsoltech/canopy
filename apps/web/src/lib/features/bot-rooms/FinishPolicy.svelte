<script lang="ts">
  import { finishModeLabel, finishPolicyOptions } from "@canopy/ui/finish-policy";
  import { onMount } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import type { ui } from "@canopy/contracts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import HintIcon from "#lib/shared/ui/HintIcon.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import { finishPolicy, type ScopeKind } from "./api.ts";

  let { kind, id, class: className }: { kind: ScopeKind; id: string; class?: ClassValue } = $props();

  let policy = $state.raw<ui.BotFinishPolicy>();
  let draft = $state("");
  let open = $state(false);
  let busy = $state(false);
  let error = $state("");

  function explainMode(mode: string) {
    switch (mode) {
      case "off":
        return "Canopy skips checks for missing results or claims that conflict with the evidence.";
      case "shadow":
        return "Canopy checks a sample of replies for missing results and keeps the findings private.";
      case "findings":
        return "Canopy flags missing results and conflicting claims next to the original reply.";
      case "correct":
        return "If a reply misses part of your request or contradicts the evidence, Canopy can add a separate correction.";
      case "continue":
        return "If a result is missing, Canopy can take one step you authorized to complete the task.";
      default:
        return "Canopy compares the reply with your request and the available evidence.";
    }
  }

  async function load() {
    error = "";

    try {
      policy = await finishPolicy(kind, id);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Could not load finish checks. Try again.";
    }
  }

  onMount(() => {
    void load();
  });

  function edit() {
    if (!policy) return;
    draft = policy.mode === "off" ? "correct" : policy.mode;
    open = true;
  }

  async function save() {
    if (busy) return;
    busy = true;
    error = "";

    try {
      policy = await finishPolicy(kind, id, draft);
      open = false;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Could not save finish checks. Try again.";
    } finally {
      busy = false;
    }
  }
</script>

<div class={["grid gap-2", className]}>
  {#if policy}
    <div class="flex flex-wrap items-center justify-between gap-x-1 gap-y-2">
      <div class="flex min-w-0 items-center gap-1 text-sm">
        <span class="wrap-anywhere">{finishModeLabel(policy.effectiveMode)}</span>
        <HintIcon label="About finish checks" placement="bottom" text={explainMode(policy.effectiveMode)} />
      </div>
      <Button size="sm" onclick={edit}>{policy.mode === "off" ? "Enable finish checks" : "Change policy"}</Button>
    </div>
  {:else if !error}<span class="text-sm text-muted" role="status">Loading policy…</span>{/if}
  {#if error && !open}<Alert tone="error"
      >{error}{#snippet actions()}<Button onclick={load}>Retry</Button>{/snippet}</Alert
    >{/if}
</div>
<Dialog bind:open title="Finish check" dismissible={!busy}>
  <div class="grid gap-4">
    <Field label="After a reply" description={explainMode(draft)}>
      <Select bind:value={draft} options={finishPolicyOptions} disabled={busy} />
    </Field>
    {#if error}<Alert tone="error">{error}</Alert>{/if}
    <DialogActions
      ><Button disabled={busy} onclick={() => (open = false)}>Cancel</Button><Button
        variant="primary"
        loading={busy}
        onclick={save}>Save policy</Button
      ></DialogActions
    >
  </div>
</Dialog>
