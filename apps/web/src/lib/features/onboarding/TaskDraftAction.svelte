<script lang="ts">
  import { goto } from "$app/navigation";
  import { create, equals } from "@bufbuild/protobuf";
  import { type PermissionMode, Provider, ui } from "@canopy/contracts";
  import { newThreadDraftTarget } from "@canopy/domain/composer-drafts";
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { draftLimits } from "#lib/features/attachments/draft.svelte.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { draftContentJson } from "#lib/features/drafts/draft-content.ts";
  import { webDrafts } from "#lib/features/drafts/local.svelte.ts";
  import type { WebComposerDraft } from "#lib/features/drafts/state.svelte.ts";
  import type { ModelOption } from "#lib/features/models/catalog.ts";
  import { resumeNewThread } from "#lib/features/projects/placement.ts";
  import { rememberDraftPlacement } from "#lib/features/projects/draft-placement.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import { setupThreadHref } from "./setup-state.ts";
  import type { TaskStep } from "./task-setup.ts";

  let {
    message,
    workspace,
    model,
    mode,
    step,
    onopened,
    children,
    class: className,
  }: {
    message: string;
    workspace: ui.Workspace | undefined;
    model: ModelOption | undefined;
    mode: PermissionMode;
    step: TaskStep | undefined;
    onopened?: (() => void) | undefined;
    children: Snippet;
    class?: ClassValue;
  } = $props();

  const capabilities = useGatewayCapabilities();
  const settings = useSettings();

  // New thread has a single draft across projects. Its placement comes from the URL or a pending send.
  const draft = $derived.by(() => {
    void webDrafts.generation;
    const scope = capabilities?.clientPreferencesScope;

    if (scope && webDrafts.ready && webDrafts.scope === scope && settings.loaded && settings.moduleEnabled("threads"))
      return webDrafts.get(newThreadDraftTarget, draftLimits(settings));

    return undefined;
  });

  function draftBlocker(current: WebComposerDraft) {
    if (current.pendingForm || current.pendingSend) return "This draft already has a pending message.";

    if (current.locked || current.reconciling) return "This draft has an action in progress.";

    if (current.files.files.some((file) => file.status === "uploading")) return "Wait for the files to upload.";

    return current.files.blocker;
  }

  const protectedDraft = $derived(draft && draftBlocker(draft));

  let confirmation = $state.raw<{ draft: WebComposerDraft; fingerprint: string }>();
  let opening = $state(false);
  let error = $state("");

  function fingerprint(current: WebComposerDraft) {
    return JSON.stringify([
      draftContentJson(current.content()),
      current.files.files.map((file) => [file.key, file.status]),
      workspace?.projectId,
      workspace?.id,
      model?.key,
      mode,
      message,
    ]);
  }

  async function openComposer(href: string, opened?: () => void) {
    opening = true;
    error = "";

    try {
      await goto(href);
      opened?.();
    } catch {
      error = "Could not open the draft. Try again.";
    } finally {
      opening = false;
    }
  }

  function openDraft(replace = false) {
    if (opening || !draft || draft.retired) return;

    if (protectedDraft) return void openComposer(resumeNewThread);

    if (step || !workspace || !model) return;
    error = "";
    draft.activate();
    const content = draft.content();
    const empty = create(ui.ComposerDraftContentSchema, { clientRequestId: content.clientRequestId });

    // A choice such as an advisor, role or sandbox profile also belongs to the owner, even without text.
    if (!replace && (draft.files.files.length || !equals(ui.ComposerDraftContentSchema, content, empty))) {
      confirmation = { draft, fingerprint: fingerprint(draft) };

      return;
    }

    // Explicitly clear any previous sandbox binding so a later save cannot reinstate it.
    draft.selectSandboxPermissions(mode, undefined);
    draft.restore({
      text: message,
      mentions: [],
      quotes: [],
      files: [],
      choices: {
        provider: Provider[model.provider],
        providerProfileId: model.profileId,
        model: model.model,
        permissionMode: mode,
        agentRole: "",
      },
    });
    draft.local.flush();
    rememberDraftPlacement(draft, workspace);
    void openComposer(setupThreadHref(workspace), onopened);
  }

  function resolveConfirmation(replace: boolean) {
    const shown = confirmation;
    confirmation = undefined;

    if (
      !shown ||
      !draft ||
      draft.retired ||
      shown.draft !== draft ||
      shown.fingerprint !== fingerprint(draft) ||
      protectedDraft
    ) {
      error = "The draft or setup changed. Open the draft again to review it.";

      return;
    }

    if (replace) openDraft(true);
    else void openComposer(resumeNewThread);
  }
</script>

<div class={["grid min-w-0 gap-2", className]}>
  <p class="min-h-6 text-base/6 wrap-anywhere text-muted sm:text-sm/6" role="status">
    {#if protectedDraft || step}
      {protectedDraft ?? step?.text}
    {:else if draft}
      {@render children()}
    {:else}
      Checking setup…
    {/if}
  </p>
  {#if protectedDraft || !step || step.action}
    <div class="flex min-h-10 flex-wrap items-start gap-2 sm:min-h-9">
      {#if protectedDraft || (!step && draft)}
        <Button
          data-guide={protectedDraft ? "draft-existing" : "draft-open"}
          variant="primary"
          loading={opening}
          onclick={() => openDraft()}
        >
          {protectedDraft ? "Open existing draft" : "Open thread draft"}
        </Button>
      {:else if step?.action}
        {#if "href" in step.action}
          <ButtonLink data-guide="draft-setup" variant="primary" href={step.action.href}>{step.action.label}</ButtonLink
          >
        {:else}
          <Button data-guide="draft-setup" variant="primary" onclick={step.action.run}>{step.action.label}</Button>
        {/if}
      {/if}
    </div>
  {/if}
  {#if error}<Alert tone="error">{error}</Alert>{/if}
</div>

<Dialog
  bind:open={
    () => Boolean(confirmation),
    (open) => {
      if (!open) confirmation = undefined;
    }
  }
  title="Replace this draft?"
  description="This replaces the unsent message, its attachments and draft settings."
>
  <DialogActions>
    <Button data-guide="draft-keep" data-autofocus onclick={() => resolveConfirmation(false)}>Keep draft</Button>
    <Button variant="danger" onclick={() => resolveConfirmation(true)}>Replace draft</Button>
  </DialogActions>
</Dialog>
