<script lang="ts">
  import { Provider, ProviderProfileKind, type ui } from "@canopy/contracts";
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { idFromLabel, providerCall } from "#lib/features/providers/instances.ts";
  import ProxyPicker from "#lib/features/proxies/ProxyPicker.svelte";
  import { HttpError } from "#lib/shared/http.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import FieldError from "#lib/shared/ui/FieldError.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";

  let {
    pool,
    onadded,
    onexited,
    class: className,
  }: {
    pool: ui.WorkerPool;
    onadded: (provider: string, id: string) => void;
    onexited: () => void;
    class?: ClassValue;
  } = $props();

  let open = $state(true);
  let provider = $state("codex");
  let label = $state(untrack(() => pool.name.trim()));
  const id = $derived(idFromLabel(label));
  let proxyId = $state("");
  let saving = $state(false);
  let error = $state("");

  async function add(event: SubmitEvent) {
    event.preventDefault();

    if (saving || !proxyId) return;

    if (!id || id === "native") {
      error = "Choose a different profile name with at least one English letter or number.";

      return;
    }

    error = "";
    saving = true;

    try {
      await providerCall("save", {
        create: true,
        harness: provider === "codex" ? Provider.CODEX : Provider.CLAUDE,
        id,
        label: label.trim(),
        kind: ProviderProfileKind.CLIPROXYAPI,
        proxyId,
        allWorkers: false,
        workerIds: [],
      });
      onadded(provider, id);
      open = false;
    } catch (cause) {
      error =
        cause instanceof HttpError && cause.status === 409
          ? "This profile ID is in use. Choose a different name."
          : "Couldn’t add the profile. Check the name and proxy, then try again.";
    } finally {
      saving = false;
    }
  }
</script>

<Dialog bind:open title="Add agent profile" dismissible={!saving} {onexited} class={className}>
  <form onsubmit={add} class="grid min-w-0 gap-4 text-base/6 sm:text-sm/6">
    <p class="text-muted">
      Canopy saves this profile in Providers even if you cancel pool setup. Existing workers won’t receive it.
    </p>
    <fieldset disabled={saving} class="grid min-w-0 gap-4">
      <SegmentedChoice
        label="Agent"
        options={[
          { value: "codex", label: "Codex" },
          { value: "claude", label: "Claude" },
        ]}
        bind:value={
          () => provider,
          (next) => {
            if (next !== provider) proxyId = "";
            provider = next;
          }
        }
      />
      <Field class="min-w-0 wrap-anywhere" label="Profile name" description={id ? "Profile ID · " + id : ""}>
        <Input name="profileName" bind:value={label} maxlength={80} required />
      </Field>
      <ProxyPicker harness={provider === "codex" ? Provider.CODEX : Provider.CLAUDE} bind:value={proxyId} requireKey />
    </fieldset>
    {#if error}<FieldError message={error} />{/if}
    <DialogActions>
      <Button disabled={saving} onclick={() => (open = false)}>Cancel</Button>
      <Button type="submit" variant="primary" loading={saving} disabled={!proxyId || !label.trim()}>Add profile</Button>
    </DialogActions>
  </form>
</Dialog>
