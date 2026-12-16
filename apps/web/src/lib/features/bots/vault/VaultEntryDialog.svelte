<script lang="ts">
  import { flushSync } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import AccessScope from "./AccessScope.svelte";
  import VaultNotice from "./VaultNotice.svelte";
  import type { Vault } from "./vault.svelte.ts";
  import {
    browserConsent,
    fieldName,
    fieldsFor,
    kinds,
    kindName,
    plausibleOrigin,
    profile,
    siteOrigin,
    validScope,
  } from "./vault.ts";

  let {
    open = $bindable(false),
    vault,
    botName,
    class: className,
  }: { open?: boolean; vault: Vault; botName?: string; class?: ClassValue } = $props();

  const request = $derived(vault.data?.request);
  let name = $state("");
  let website = $state("");
  let selected = $state("login");
  const kind = $derived(request?.operation ?? selected);
  const consent = $derived(browserConsent(kind));
  const fields = $derived(fieldsFor(kind).filter((key) => !request || request.fields.includes(key)));
  const required = $derived(Boolean(request) || !profile(kind));
  const origin = $derived(request?.origin ?? (kind === "plausible" ? plausibleOrigin : siteOrigin(website.trim())));
  const disabled = $derived(Boolean(vault.busy));
  let attempted = $state(false);
  let values = $state<Record<string, string>>({});
  const hasData = $derived(fields.some((key) => values[key]?.trim()));

  const title = $derived.by(() => {
    if (!request) return "Save vault entry";

    if (profile(kind) && consent) return consent.allow;

    return `Save vault entry · ${kindName(kind)}`;
  });

  const duplicate = $derived(
    vault.data?.entries.some((entry) => entry.kind === kind && entry.origin === origin && entry.name === name.trim()),
  );

  // Clear all private fields when the dialog closes or the owner switches the entry type.
  $effect(() => {
    void kind;

    if (!open) {
      name = "";
      website = "";
    }

    values = {};
    attempted = false;
  });

  function fieldError(key: string) {
    const value = values[key];

    if (!value?.trim()) return required ? "Enter a value for this field." : undefined;

    if (key === "site_id" && !/^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/i.test(value))
      return "Enter the site domain without https:// or a path.";

    if (key === "api_key" && !/^[a-z0-9._~+/-]+=*$/i.test(value))
      return "Check the API key for spaces or extra characters.";
  }

  async function submit() {
    if (vault.disabled) return;
    attempted = true;

    if (!name.trim() || duplicate || !origin || !hasData || fields.some(fieldError)) return;

    if (vault.requestId && (!request || request.status !== "pending" || !validScope(request))) return;

    const data: Record<string, string> = {};

    for (const key of fields) {
      const value = values[key];

      if (value?.trim()) data[key] = value;
    }

    values = {};
    attempted = false;

    const action = request ? (consent?.save ?? "save_grant") : "save";

    if (await vault.update({ action, name: name.trim(), origin, kind, values: data })) open = false;
  }
</script>

<svelte:window onpagehide={() => flushSync(() => (open = false))} />

<Dialog bind:open {title} dismissible={!disabled} stickyHeader class={className} onexited={() => (selected = "login")}>
  <form
    method="dialog"
    autocomplete="off"
    class="grid min-w-0 gap-4"
    onsubmit={(event) => {
      event.preventDefault();
      void submit();
    }}
  >
    {#if request}
      <AccessScope {request} botName={botName ?? "Bot"} />
    {:else}
      <Field label="Entry type">
        <Select bind:value={selected} options={kinds} {disabled} />
      </Field>
      {#if kind === "plausible"}
        <p class="text-sm wrap-anywhere text-muted">{plausibleOrigin}</p>
      {:else}
        <Field
          label="Website"
          description="Use an HTTPS address without a path, such as https://shop.example.com."
          error={attempted && !origin ? "Enter an HTTPS domain without a path." : undefined}
        >
          <Input
            type="url"
            maxlength={2048}
            required
            bind:value={website}
            autocomplete="off"
            spellcheck={false}
            {disabled}
          />
        </Field>
      {/if}
    {/if}
    <Field
      label="Entry name"
      error={duplicate ? "This site already has an entry with this name. Choose another name." : undefined}
      description={kind === "plausible"
        ? "Only you see this site label."
        : "Use a name you recognize without private details."}
    >
      <Input required maxlength={80} bind:value={name} autocomplete="off" {disabled} />
    </Field>
    {#if !required}
      <p class="text-sm text-muted">Fill in at least one field.</p>
    {/if}
    {#key kind}
      <div class={["grid min-w-0 gap-4", profile(kind) && "sm:grid-cols-2"]}>
        {#each fields as key (key)}
          <Field
            label={fieldName(key)}
            class={[key === "address" && "sm:col-span-2"]}
            description={key === "site_id" ? "Enter the domain you track in Plausible, such as example.com." : ""}
            error={attempted ? fieldError(key) : undefined}
          >
            <Input
              maxlength={key === "site_id" ? 253 : key === "api_key" ? 1024 : 2048}
              type={key === "password" || key === "api_key" ? "password" : "text"}
              autocomplete="off"
              autocapitalize="off"
              spellcheck={false}
              {required}
              {disabled}
              bind:value={values[key]}
            />
          </Field>
        {/each}
      </div>
    {/key}
    {#if attempted && !required && !hasData}<p role="alert" class="text-sm text-rose-700 dark:text-rose-400">
        Enter at least one value.
      </p>{/if}
    <VaultNotice {vault} />
    {#if request && profile(kind)}
      <p class="text-sm/5">
        Canopy saves these {kind === "billing" ? "billing" : "shipping"} details in your personal vault.
      </p>
    {/if}
    <DialogActions>
      <Button {disabled} onclick={() => (open = false)}>Cancel</Button>
      <Button variant="primary" type="submit" disabled={vault.disabled || duplicate || !name.trim()} loading={disabled}>
        {request ? (consent?.saveAndAllow ?? "Save and allow") : "Save entry"}
      </Button>
    </DialogActions>
  </form>
</Dialog>
