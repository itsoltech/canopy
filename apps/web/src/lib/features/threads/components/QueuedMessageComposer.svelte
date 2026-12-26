<script lang="ts">
  import { create } from "@bufbuild/protobuf";
  import { PermissionMode, ui } from "@canopy/contracts";
  import { onMount, tick, untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { ROLE_MENTIONS_OFF, hasRoleMentions } from "#lib/features/agent-roles/enabled.ts";
  import { AttachmentDraft, limitsOf } from "#lib/features/attachments/draft.svelte.ts";
  import { trimValue } from "#lib/features/mentions/editor.ts";
  import type { MentionSources } from "#lib/features/mentions/sources.svelte.ts";
  import { mentionsKey } from "#lib/features/mentions/wire.ts";
  import ModelControls from "#lib/features/models/ModelControls.svelte";
  import { useThreadModels } from "#lib/features/models/model-catalog.svelte.ts";
  import WorkerHoverCard from "#lib/features/overview/WorkerHoverCard.svelte";
  import { playful } from "#lib/features/playful/mode.ts";
  import { toWire, useQuoteDrafts } from "#lib/features/quotes/quote-drafts.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { registerUnsentWork } from "#lib/features/workers/unsent-work.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import { composerTurnContent } from "../composer-turn-content.ts";
  import { fullAutoAvailable, permissionKey } from "../labels.ts";
  import type { QueuedComposerEdit } from "../queued-composer-edit.ts";
  import { profileIdValue } from "../providers.ts";
  import { sandboxShellUnavailable } from "../sandbox-profiles.ts";
  import ComposerAccess from "./ComposerAccess.svelte";
  import ComposerBox from "./ComposerBox.svelte";
  import ComposerContextRow from "./ComposerContextRow.svelte";
  import PermissionPicker from "./PermissionPicker.svelte";

  let {
    turn,
    thread,
    worker,
    sources,
    rolesEnabled,
    disabled,
    note,
    onsave,
    oncancel,
    box = $bindable(),
    class: className,
  }: {
    turn: ui.Turn;
    thread: ui.Thread;
    worker: ui.Worker | undefined;
    sources: MentionSources;
    rolesEnabled: boolean;
    disabled: boolean;
    note?: string | undefined;
    onsave: (turn: ui.Turn, edit: QueuedComposerEdit) => Promise<string | undefined>;
    oncancel: () => void;
    box?: ComposerBox | undefined;
    class?: ClassValue;
  } = $props();

  // Capture the revision together with the content. Stream updates cannot advance an open edit's revision.
  const original = untrack(() => turn);

  const initial = composerTurnContent(
    original,
    original.messageText ||
      (original.platformNote || original.attachments.length || original.quotes.length ? "" : original.inputText),
  );

  let text = $state(initial.text);
  let mentions = $state(initial.mentions);
  let model = $state(original.model);
  let effort = $state(original.effort);
  let serviceTier = $state(original.serviceTier);
  let permissionMode = $state(original.permissionMode);

  const settings = useSettings();
  const files = new AttachmentDraft(() => limitsOf(settings.attachmentLimits));

  files.files = initial.files;

  const quoteKey = crypto.randomUUID();
  const citations = useQuoteDrafts();
  const quotes = $derived(citations.list(quoteKey));

  onMount(() => {
    citations.place(quoteKey, initial.quotes);
    const disconnect = citations.routeAdditions(thread.id, quoteKey);
    const editor = box;
    void tick().then(() => editor?.focus(true));

    return () => {
      disconnect();
      citations.clear(quoteKey);
      files.clear();
    };
  });

  const destination = $derived(original.providerSelection);

  const defaults = $derived.by(() => {
    if (
      !destination ||
      (destination.provider === thread.provider &&
        profileIdValue(destination.providerProfileId) === profileIdValue(thread.providerProfileId))
    )
      return thread;
    const pending = thread.pendingProviderSelection;

    return pending &&
      pending.provider === destination.provider &&
      profileIdValue(pending.providerProfileId) === profileIdValue(destination.providerProfileId)
      ? pending
      : destination;
  });

  const forModel = $derived({
    ...thread,
    provider: defaults.provider,
    providerProfileId: defaults.providerProfileId,
    model: model || defaults.model,
  });

  const offer = useThreadModels(() => ({ thread: forModel, worker }));

  const originalMentions = mentionsKey(initial.mentions);
  const originalQuotes = JSON.stringify(initial.quotes.map(toWire));

  const changed = $derived(
    text !== initial.text ||
      mentionsKey(mentions) !== originalMentions ||
      JSON.stringify(quotes.map(toWire)) !== originalQuotes ||
      model !== original.model ||
      effort !== original.effort ||
      serviceTier !== original.serviceTier ||
      permissionMode !== original.permissionMode,
  );

  let saving = $state(false);
  let error = $state<string>();
  const problem = $derived(!rolesEnabled && hasRoleMentions(mentions) ? ROLE_MENTIONS_OFF : undefined);

  $effect(() => registerUnsentWork(() => changed || saving));

  async function save(event: SubmitEvent) {
    event.preventDefault();

    if (disabled || saving || files.blocker || problem) return;

    if (!changed) return oncancel();
    const trimmed = trimValue({ text, mentions, quotes });
    // Leading whitespace before ! deliberately makes this plain text.
    const literalBang = text.trimStart().startsWith("!") && !text.startsWith("!");
    const outgoing = literalBang ? { text: text.trimEnd(), mentions, quotes } : trimmed;

    if (!outgoing.text && !files.attached.length && !quotes.length) return;
    saving = true;
    error = undefined;

    try {
      error = await onsave(original, {
        text: outgoing.text,
        playfulMode: playful.enabled,
        mentions: files.wire(outgoing.mentions),
        quotes: (outgoing.quotes ?? []).map((q) => create(ui.QuoteSchema, toWire(q))),
        attachmentIds: files.ids,
        ...(model !== original.model && { model }),
        ...(effort !== original.effort && { effort }),
        ...(serviceTier !== original.serviceTier && { serviceTier }),
        ...(permissionMode !== original.permissionMode && { permissionMode }),
      });
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      saving = false;
    }
  }
</script>

<form class={["grid min-w-0 grid-cols-1 gap-2", className]} onsubmit={save}>
  {#if error}<Alert tone="error">{error}</Alert>{/if}
  {#if problem}<Alert tone="warning">{problem}</Alert>{/if}
  <ComposerBox
    bind:this={box}
    label="Edit queued message"
    shell
    shellUnavailable={thread.sandboxProfile ? sandboxShellUnavailable : undefined}
    bind:value={text}
    bind:mentions
    {sources}
    draft={files}
    {quoteKey}
    elementCount={quotes.length}
    fileThreadId={thread.id}
    disabled={disabled || saving}
    sending={saving}
    blockedReason={disabled ? note : problem}
    {oncancel}
  >
    {#snippet elements()}
      <div class="flex items-center justify-between gap-2 px-4 pt-2">
        <p class="text-sm/5 font-medium text-ink">Editing queued message</p>
        <Button size="sm" variant="ghost" disabled={saving} onclick={oncancel}>Cancel</Button>
      </div>
    {/snippet}
    {#snippet controls()}
      {#if offer.current}
        <ModelControls
          adaptive
          unified={settings.tipsEnabled}
          permissions={panelPermissions}
          permissionMode={permissionKey(permissionMode || thread.permissionMode)}
          options={offer.options}
          bind:option={() => offer.current, (next) => (model = next?.model ?? "")}
          bind:effort={() => effort || undefined, (next) => (effort = next ?? "")}
          bind:serviceTier={() => serviceTier, (next) => (serviceTier = next ?? "")}
          inherited={defaults.effort || undefined}
          inheritedServiceTier={defaults.serviceTier}
          showSpeed
          workerId={thread.workerId}
          disabled={disabled || saving}
          class="flex-1 justify-end"
        />
      {/if}
    {/snippet}
    {#snippet meta()}
      <ComposerContextRow
        permissionControl={!offer.current ? fallbackPermissions : settings.tipsEnabled ? undefined : panelPermissions}
        reviewControl={offer.current && thread.runtime === "worker" ? review : undefined}
      >
        {#snippet computerControl()}<WorkerHoverCard {worker} {note} class="max-w-full" />{/snippet}
      </ComposerContextRow>
    {/snippet}
  </ComposerBox>
</form>

{#snippet review()}
  {#if offer.current}
    <ComposerAccess
      {worker}
      model={offer.current}
      target={{ thread }}
      mode={permissionKey(permissionMode || thread.permissionMode)}
      profile={thread.sandboxProfile?.profile}
      shell={text.startsWith("!")}
    />
  {/if}
{/snippet}

{#snippet permissionControl(compact: boolean)}
  <PermissionPicker
    {compact}
    scope="message"
    value={permissionKey(permissionMode || thread.permissionMode)}
    provider={defaults.provider}
    fullAuto={fullAutoAvailable(defaults.provider, worker?.os)}
    fixed={Boolean(thread.sandboxProfile)}
    sandboxProfileName={thread.sandboxProfile?.profile?.name}
    disabled={disabled || saving || Boolean(thread.sandboxProfile)}
    onselect={(mode) => (permissionMode = PermissionMode[mode])}
  />
{/snippet}

{#snippet panelPermissions()}{@render permissionControl(true)}{/snippet}

{#snippet fallbackPermissions()}{@render permissionControl(false)}{/snippet}
