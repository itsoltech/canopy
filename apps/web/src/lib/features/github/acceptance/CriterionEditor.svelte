<script lang="ts">
  import { create } from "@bufbuild/protobuf";
  import { github } from "@canopy/contracts";
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import Evidence from "./Evidence.svelte";
  import { selection, type EvidenceOption } from "./evidence.ts";

  let {
    threadId,
    item,
    headSha,
    options,
    busy,
    error,
    incomplete,
    artifactError,
    onsave,
    onremove,
    onclose,
    class: className,
  }: {
    threadId: string;
    item?: github.AcceptanceCriterion | undefined;
    headSha: string;
    options: EvidenceOption[];
    busy: boolean;
    error: string;
    incomplete: boolean;
    artifactError: boolean;
    onsave: (edit: github.AcceptanceEdit) => Promise<boolean>;
    onremove: (id: string) => Promise<boolean>;
    onclose: () => void;
    class?: ClassValue;
  } = $props();

  const formId = $props.id();
  let open = $state(true);
  let removing = $state(false);
  let requirement = $state(untrack(() => item?.requirement ?? ""));

  let key = $state(
    untrack(() => (item && item.state !== github.AcceptanceState.OUTDATED ? selection(item.evidence) : "")),
  );

  let verified = $state(false);
  const option = $derived(options.find((entry) => entry.value === key));
  const evidence = $derived(option?.evidence);
  const ready = $derived(!!requirement.trim() && !!option && (evidence?.case !== "artifact" || verified));

  async function save() {
    if (busy || !ready || !evidence) return;
    const edit = create(github.AcceptanceEditSchema, { id: item?.id ?? "", requirement });

    if (evidence.case === "artifact") edit.evidence = evidence;
    else if (evidence.case === "check") edit.evidence = { case: "checkNodeId", value: evidence.value.nodeId };

    if (await onsave(edit)) open = false;
  }
</script>

<Dialog
  bind:open
  title={removing ? "Remove criterion?" : item ? "Edit criterion" : "Add criterion"}
  dismissible={!busy}
  onexited={onclose}
  class={className}
>
  {#if removing}
    <p class="wrap-anywhere">{item?.requirement}</p>
    <p class="mt-2 text-sm text-muted">Canopy keeps earlier versions in the acceptance history.</p>
  {:else}
    <form
      id={formId}
      class="grid min-w-0 gap-4"
      onsubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Field label="Requirement">
        <Input
          data-autofocus
          required
          maxlength={300}
          disabled={busy}
          bind:value={requirement}
          oninput={() => {
            if (item) key = "";
            verified = false;
          }}
        />
      </Field>
      <Field label={`Evidence for ${headSha.slice(0, 8)}`}>
        <Select
          aria-label="Evidence"
          {options}
          value={key}
          disabled={busy}
          onchange={(value) => {
            key = value;
            verified = false;
          }}
        />
      </Field>
      {#if !option}
        <Alert>That evidence is unavailable. Choose another source.</Alert>
      {:else if evidence?.case}
        <Evidence {threadId} {evidence} preview={option.preview} />
        {#if evidence.case === "artifact"}
          <Checkbox
            name="verified"
            label={`I verified this requirement at ${headSha.slice(0, 8)} using this artifact`}
            bind:checked={verified}
            disabled={busy}
          />
        {/if}
      {:else if item?.evidence.case}
        <p class="text-sm text-muted">Choose evidence again or save this requirement without it.</p>
      {/if}
      {#if incomplete}<p class="text-sm text-muted">
          Some CI checks are unavailable. Choose a listed source or try again later.
        </p>{/if}
      {#if artifactError}<p class="text-sm text-muted">
          Couldn’t load thread artifacts. Close this dialog and refresh the pull request.
        </p>{/if}
    </form>
  {/if}
  {#if error}<Alert class="mt-3">{error}</Alert>{/if}
  {#snippet footer()}
    <DialogActions>
      {#if item && !removing}
        <Button variant="ghost" disabled={busy} onclick={() => (removing = true)} class="sm:mr-auto"
          >Remove criterion</Button
        >
      {/if}
      <Button variant="ghost" disabled={busy} onclick={() => (removing ? (removing = false) : (open = false))}
        >Cancel</Button
      >
      {#if removing && item}
        <Button
          variant="danger"
          loading={busy}
          onclick={async () => {
            if (item && (await onremove(item.id))) open = false;
          }}>Remove criterion</Button
        >
      {:else}
        <Button variant="primary" form={formId} type="submit" loading={busy} disabled={!ready}>Save criterion</Button>
      {/if}
    </DialogActions>
  {/snippet}
</Dialog>
