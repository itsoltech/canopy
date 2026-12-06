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
  import Select from "#lib/shared/ui/Select.svelte";
  import { finishPolicy, type ScopeKind } from "./api.ts";

  let {
    kind,
    id,
    projectId,
    class: className,
  }: { kind: ScopeKind; id: string; projectId?: string; class?: ClassValue } = $props();

  let policy = $state.raw<ui.BotFinishPolicy>();
  let ceiling = $state("continue");
  let draft = $state("");
  let open = $state(false);
  let busy = $state(false);
  let error = $state("");

  const options = $derived(finishPolicyOptions(kind, ceiling));

  async function load() {
    error = "";

    try {
      const [current, parent] = await Promise.all([
        finishPolicy(kind, id),
        projectId ? finishPolicy("project", projectId) : undefined,
      ]);

      ceiling = parent?.effectiveMode ?? "continue";
      policy = current;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Could not load finish checks. Try again.";
    }
  }

  onMount(() => {
    void load();
  });

  function edit() {
    if (!policy) return;
    draft = policy.mode === "off" && kind !== "room" ? "correct" : policy.mode || "inherit";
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
    <div class="flex flex-wrap items-center justify-between gap-2">
      <span class="text-sm"
        >{policy.mode === "inherit" || (!policy.mode && kind === "room")
          ? `Project setting · ${finishModeLabel(policy.effectiveMode)}`
          : finishModeLabel(policy.effectiveMode)}</span
      >
      <Button size="sm" onclick={edit}
        >{policy.mode === "off" && kind !== "room" ? "Enable finish checks" : "Change policy"}</Button
      >
    </div>
  {:else if !error}<span class="text-sm text-muted" role="status">Loading policy…</span>{/if}
  {#if error && !open}<Alert tone="error"
      >{error}{#snippet actions()}<Button onclick={load}>Retry</Button>{/snippet}</Alert
    >{/if}
</div>
<Dialog bind:open title="Finish check" dismissible={!busy}>
  <div class="grid gap-4">
    <Field
      label="After a reply"
      description="Choose how Canopy handles a missing result or a claim that conflicts with the evidence."
    >
      <Select bind:value={draft} {options} disabled={busy} />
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
