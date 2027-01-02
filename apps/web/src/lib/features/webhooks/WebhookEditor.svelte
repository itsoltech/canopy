<script lang="ts">
  import { clone, create, equals } from "@bufbuild/protobuf";
  import { ui } from "@canopy/contracts";
  import { sameItems } from "@canopy/domain/same-items";
  import { tick, untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import { localValue, parseDateTime } from "#lib/shared/ui/date-time.ts";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Fieldset from "#lib/shared/ui/Fieldset.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import type { WebhookChange } from "./api.ts";
  import { authTypes, events, hasFilters, toggle } from "./webhook-options.ts";
  import WebhookFilters from "./WebhookFilters.svelte";
  import WebhookProblem from "./WebhookProblem.svelte";

  let {
    webhook,
    saving,
    error,
    onsave,
    onclose,
    class: className,
  }: {
    webhook: ui.Webhook | undefined;
    saving: boolean;
    error: string;
    onsave: (change: WebhookChange) => void;
    onclose: () => void;
    class?: ClassValue;
  } = $props();

  const initial = untrack(() => webhook);
  const initialFilters = initial?.filters ?? create(ui.WebhookFiltersSchema);
  const initialExpiry = initial?.expiresAt ? localValue(new Date(initial.expiresAt)) : "";
  const formId = $props.id();

  let form = $state<HTMLFormElement>();
  let open = $state(true);
  let attempted = $state(false);
  let name = $state(initial?.name ?? "");
  let url = $state("");
  let enabled = $state(initial?.enabled ?? true);
  let subscribed = $state(initial?.events ?? ["turn.completed"]);
  let filters = $state(clone(ui.WebhookFiltersSchema, initialFilters));
  let filtersOpen = $state(hasFilters(initialFilters));
  let authType = $state(initial?.authType ?? "hmac_sha256");
  let signatureHeader = $state(initial?.signatureHeader || "X-Canopy-Signature");
  let secret = $state("");
  let oneShot = $state(initial?.oneShot ?? false);
  let expiresAt = $state(initialExpiry);

  const bearer = $derived(authType === "bearer");
  const signed = $derived(authType === "hmac_sha256");
  const replaceToken = $derived(bearer && initial?.authType === "bearer" && !!url.trim());
  const secretLabel = $derived(bearer ? "Bearer token" : "Signing secret");

  const secretHint = $derived(
    replaceToken
      ? "Enter a new token for the new URL."
      : initial?.authType === authType
        ? "Leave blank to keep the current value."
        : "Leave blank for Canopy to generate one when you save.",
  );

  const urlError = $derived.by(() => {
    const value = url.trim();

    if (!value && initial) return "";
    const target = URL.parse(value);

    return target?.protocol === "https:" && !target.username && !target.password && !value.includes("#")
      ? ""
      : "Enter a public HTTPS URL without a username, password or fragment.";
  });

  const secretError = $derived(
    replaceToken && !secret
      ? "Enter a new bearer token."
      : bearer && secret && !/^[\x21-\x7e]+$/.test(secret)
        ? "Use a token without spaces or control characters."
        : secret && !secret.trim()
          ? "Enter a secret or clear this field."
          : "",
  );

  const expiry = $derived(parseDateTime(expiresAt));

  // Sending unchanged routing fields cancels queued deliveries. Keep untouched credentials and
  // preserve the full precision of an existing expiry when the local picker hasn't changed.
  const change = $derived<WebhookChange>({
    action: initial ? "update" : "create",
    webhookId: initial?.id,
    name: name.trim() === initial?.name ? undefined : name.trim(),
    url: url.trim() || undefined,
    enabled: enabled === initial?.enabled ? undefined : enabled,
    events: initial && sameItems(subscribed, initial.events) ? undefined : subscribed,
    filters: equals(ui.WebhookFiltersSchema, filters, initialFilters) ? undefined : filters,
    authType: authType === initial?.authType && !secret ? undefined : authType,
    signatureHeader: signed && signatureHeader.trim() !== initial?.signatureHeader ? signatureHeader.trim() : undefined,
    secret: authType !== "none" && secret ? secret : undefined,
    oneShot: oneShot === initial?.oneShot ? undefined : oneShot,
    expiresAt: expiresAt === initialExpiry ? undefined : (expiry?.toISOString() ?? ""),
  });

  const cancels = $derived(
    !!initial &&
      Boolean(
        change.url ||
        change.events ||
        change.filters ||
        change.authType ||
        change.signatureHeader !== undefined ||
        change.secret ||
        change.expiresAt !== undefined ||
        change.enabled === false,
      ),
  );

  const changed = $derived(
    !initial || cancels || change.name !== undefined || change.enabled !== undefined || change.oneShot !== undefined,
  );

  async function submit(event: SubmitEvent) {
    event.preventDefault();

    if (saving || !changed) return;
    attempted = true;

    if (
      !name.trim() ||
      urlError ||
      !subscribed.length ||
      secretError ||
      (signed && !signatureHeader.trim()) ||
      (expiresAt && !expiry)
    ) {
      await tick();
      const field = form?.querySelector<HTMLElement>("[aria-invalid=true], [data-invalid-events] input");
      field?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: "center" });

      return;
    }

    onsave(change);
  }
</script>

<Dialog
  bind:open
  title={initial ? "Edit webhook" : "Add webhook"}
  onexited={onclose}
  dismissible={!saving}
  stickyHeader
  fullscreen
  size="lg"
  class={className}
>
  <form bind:this={form} id={formId} method="post" autocomplete="off" novalidate onsubmit={submit}>
    <fieldset disabled={saving} class="grid min-w-0 grid-cols-1 gap-4">
      <Field label="Name" error={attempted && !name.trim() ? "Enter a name." : ""}>
        <Input data-autofocus name="name" required maxlength={256} placeholder="Build updates" bind:value={name} />
      </Field>
      <Field
        label={initial ? "New URL" : "Receiver URL"}
        description={initial
          ? `Leave blank to keep the private URL at ${initial.urlOrigin}.`
          : "Choose a public HTTPS receiver you trust with final answers, working directories and pending decisions."}
        optional={!!initial}
        error={attempted ? urlError : ""}
      >
        <Input
          name="url"
          inputmode="url"
          autocomplete="off"
          autocapitalize="off"
          spellcheck={false}
          required={!initial}
          maxlength={4096}
          placeholder="https://example.com/webhooks"
          bind:value={url}
        />
      </Field>
      <Fieldset legend="Events" error={attempted && !subscribed.length ? "Choose at least 1 event." : ""}>
        <div
          class="grid grid-cols-1 gap-x-4 sm:grid-cols-2"
          data-invalid-events={(attempted && !subscribed.length) || undefined}
        >
          {#each events as event (event.value)}
            <Checkbox
              name="events"
              value={event.value}
              label={event.label}
              bind:checked={
                () => subscribed.includes(event.value), () => (subscribed = toggle(subscribed, event.value))
              }
            />
          {/each}
        </div>
      </Fieldset>
      <Disclosure
        bind:open={filtersOpen}
        class="border-y border-divider"
        summaryClass="py-2 text-base/6 font-medium sm:text-sm/6"
      >
        {#snippet summary()}
          <span class="flex flex-wrap justify-between gap-2">
            Filters
            <span class="font-normal text-muted">{hasFilters(filters) ? "Filtered threads" : "All threads"}</span>
          </span>
        {/snippet}
        <WebhookFilters bind:filters class="pb-3" />
      </Disclosure>
      <div class="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
        <Field label="Authentication">
          <Select name="authType" options={authTypes} bind:value={authType} onchange={() => (secret = "")} />
        </Field>
        {#if signed}
          <Field
            label="Signature header"
            error={attempted && !signatureHeader.trim() ? "Enter a signature header." : ""}
          >
            <Input required name="signatureHeader" spellcheck={false} maxlength={100} bind:value={signatureHeader} />
          </Field>
        {/if}
        {#if signed || bearer}
          <Field
            label={secretLabel}
            description={secretHint}
            optional={!replaceToken}
            error={attempted ? secretError : ""}
            class={[signed && "sm:col-span-2"]}
          >
            <Input
              type="password"
              name="secret"
              autocomplete="new-password"
              data-1p-ignore
              data-bwignore
              data-lpignore="true"
              spellcheck={false}
              required={replaceToken}
              maxlength={4096}
              bind:value={secret}
            />
          </Field>
        {:else}
          <p class="text-sm/5 text-pretty text-muted">The receiver cannot verify that Canopy sent each request.</p>
        {/if}
      </div>
      <div class="grid grid-cols-1 gap-3 border-t border-divider pt-3 sm:grid-cols-2">
        <div class="grid gap-1">
          <Checkbox name="enabled" label="Enable webhook" bind:checked={enabled} />
          <Checkbox
            name="oneShot"
            label="Send once"
            description="Stop after the first successful delivery of a turn or archive event."
            bind:checked={oneShot}
          />
        </div>
        <Field
          label="Expires"
          optional
          error={attempted && expiresAt && !expiry ? "Choose a valid date and time." : ""}
        >
          <Input name="expiresAt" type="datetime-local" placeholder="Never" bind:value={expiresAt} />
        </Field>
      </div>
      {#if cancels}
        <p class="text-sm/5 text-pretty text-muted">Saving these changes cancels queued deliveries for this webhook.</p>
      {/if}
    </fieldset>
  </form>
  {#snippet footer()}
    {#if error}
      <WebhookProblem
        title="Could not save webhook"
        detail={error}
        advice="Check the receiver URL and settings, then try again."
        class="mb-3 max-h-36 overflow-y-auto"
      />
    {/if}
    <DialogActions>
      <Button disabled={saving} onclick={() => (open = false)}>Cancel</Button>
      <Button form={formId} type="submit" variant="primary" icon="check" loading={saving} disabled={!changed}>
        {initial ? "Save changes" : "Add webhook"}
      </Button>
    </DialogActions>
  {/snippet}
</Dialog>
