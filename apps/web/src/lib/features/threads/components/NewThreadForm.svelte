<script lang="ts">
  import { toJsonString } from "@bufbuild/protobuf";
  import { PermissionMode, Provider, ui } from "@canopy/contracts";
  import type { Snippet } from "svelte";
  import { enhance } from "$app/forms";
  import { page } from "$app/state";
  import DraftMoveNotice from "#lib/features/drafts/DraftMoveNotice.svelte";
  import PendingDraft from "#lib/features/drafts/PendingDraft.svelte";
  import type { WebComposerDraft } from "#lib/features/drafts/state.svelte.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { tasks } from "#lib/features/explore/catalog.ts";
  import type { NewThreadModelChoice } from "#lib/features/models/new-thread-model-choice.svelte.ts";
  import FirstSendNotice from "#lib/features/onboarding/FirstSendNotice.svelte";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import type { NewThreadPermissions } from "#lib/features/threads/new-thread-permissions.svelte.ts";
  import { threadCreations } from "#lib/features/threads/thread-creation.svelte.ts";
  import type { WorkspaceDraft } from "#lib/features/worktrees/workspace-draft.svelte.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";

  /** The form that creates a thread from the new-thread draft: what it posts and when it may go. */
  let {
    draft,
    projectId,
    workspaceId,
    model,
    permissions,
    agentRole,
    place,
    error,
    placementNote,
    sandboxNotice,
    blocked,
    busy = $bindable(),
    onremember,
    onsending,
    children,
  }: {
    draft: WebComposerDraft;
    projectId: string;
    workspaceId: string;
    model: NewThreadModelChoice;
    permissions: NewThreadPermissions;
    agentRole: string;
    place: WorkspaceDraft;
    /** The last create request failed. */
    error: string | undefined;
    placementNote: string | undefined;
    /** The selected sandbox profile cannot be used here (unless the worker note already says why not). */
    sandboxNotice: string | undefined;
    /** Something keeps the message from going (the composer says what). */
    blocked: boolean;
    busy: boolean;
    /** The thread was created: its project becomes the one a new thread starts in. */
    onremember: (projectId: string) => void;
    /** The message is about to go under this creation request; the gateway may still refuse it. */
    onsending?: ((requestId: string) => void) | undefined;
    children: Snippet;
  } = $props();

  const capabilities = useGatewayCapabilities();

  function isSample() {
    if (page.url.searchParams.get("setup") !== "1" || draft.files.files.length) return false;
    const { text, mentions, quotes } = draft.content();

    return !mentions.length && !quotes.length && tasks.some((task) => !task.destination && task.message === text);
  }

  function start(formData: FormData) {
    if (blocked || busy || draft.preparing || (permissions.shellUnavailable && draft.text.startsWith("!"))) return;

    if (permissions.provider === Provider.ACP && draft.choices.sandboxProfile) {
      draft.selectSandboxPermissions(PermissionMode[permissions.mode], undefined);
      formData.set("composerContent", toJsonString(ui.ComposerDraftContentSchema, draft.outgoing()));
    }

    busy = true;
    const remembered = projectId;
    void threadCreations
      .start(draft, formData, {
        follow: formData.get("startMode") !== "voice" && isSample(),
        onsending(requestId) {
          if (remembered) onremember(remembered);
          onsending?.(requestId);
        },
      })
      .catch(() => {
        busy = false;
      });
  }

  export function startVoice(trigger: HTMLButtonElement) {
    if (!trigger.form || draft.locked || permissions.provider !== Provider.CODEX) return;
    const formData = new FormData(trigger.form);
    formData.set("startMode", "voice");
    start(formData);
  }
</script>

<form
  method="POST"
  action="?/createThread"
  class="grid gap-3 [anchor-name:--conversation-composer]"
  use:enhance={({ cancel, formData }) => {
    cancel();
    start(formData);
  }}
>
  <input type="hidden" name="projectId" value={projectId} />
  <input type="hidden" name="clientRequestId" value={draft.requestId} />
  <input type="hidden" name="composerContent" value={toJsonString(ui.ComposerDraftContentSchema, draft.outgoing())} />
  <input type="hidden" name="provider" value={model.selected?.provider ?? ""} />
  <input type="hidden" name="profileId" value={model.selected?.profileId ?? ""} />
  <input type="hidden" name="model" value={model.model} />
  <input type="hidden" name="effort" value={model.effort ?? ""} />
  <input type="hidden" name="serviceTier" value={model.serviceTier} />
  <input type="hidden" name="workspaceId" value={workspaceId} />
  <input type="hidden" name="permissionMode" value={permissions.mode} />
  <input type="hidden" name="sandboxProfileId" value={permissions.sandboxProfileId} />
  <input type="hidden" name="agentRole" value={agentRole} />
  <input type="hidden" name="workspaceMode" value={place.form?.workspaceMode ?? ""} />
  <input type="hidden" name="baseRef" value={place.form?.baseRef ?? ""} />
  <input type="hidden" name="worktreeId" value={place.form?.worktreeId ?? ""} />
  {#each draft.files.ids as id (id)}<input type="hidden" name="attachmentId" value={id} />{/each}
  {#if error}<Alert tone="error">{error}</Alert>{/if}
  {#if placementNote}<Alert tone="warning">{placementNote}</Alert>{/if}
  {#if sandboxNotice}<Alert tone="warning" title="Selected sandbox profile unavailable">
      {sandboxNotice}
    </Alert>{/if}
  {#if devicePreferences.viewLoaded && !devicePreferences.view.onboardingSent && (capabilities?.offerOnboarding || page.url.searchParams.get("setup") === "1")}
    <FirstSendNotice />
  {/if}
  {@render children()}
  <PendingDraft {draft} />
  <DraftMoveNotice {draft} />
</form>
