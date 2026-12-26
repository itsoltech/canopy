<script lang="ts">
  import { projectHref } from "#lib/features/projects/project-list.ts";
  import { projectNameForTitle, usePageTitle } from "#lib/page-title.svelte.ts";
  import { supportsSessionFork } from "@canopy/domain/harnesses";
  import CenteredContent from "#lib/shared/ui/CenteredContent.svelte";
  import { enhance } from "$app/forms";
  import { goto } from "$app/navigation";
  import { PermissionMode, ui } from "@canopy/contracts";
  import { create, toJsonString } from "@bufbuild/protobuf";
  import { webDrafts } from "#lib/features/drafts/local.svelte.ts";
  import DraftPersistence from "#lib/features/drafts/DraftPersistence.svelte";
  import DraftActions from "#lib/features/drafts/DraftActions.svelte";
  import PendingDraft from "#lib/features/drafts/PendingDraft.svelte";
  import DraftMoveNotice from "#lib/features/drafts/DraftMoveNotice.svelte";
  import { prepareDraftForm, watchDraftForm } from "#lib/features/drafts/form.ts";
  import type { ClassValue } from "svelte/elements";
  import { draftLimits } from "#lib/features/attachments/draft.svelte.ts";
  import { MentionSources } from "#lib/features/mentions/sources.svelte.ts";
  import { effectiveEffort, type ModelOption } from "#lib/features/models/catalog.ts";
  import { supportedServiceTier } from "#lib/features/models/service-tier.ts";
  import ModelControls from "#lib/features/models/ModelControls.svelte";
  import { useThreadModels } from "#lib/features/models/model-catalog.svelte.ts";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import { awayReason } from "#lib/features/computers/computers.ts";
  import ProjectMark from "#lib/shared/ui/ProjectMark.svelte";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import { availablePermissionMode, fullAutoAvailable, inheritedMode, permissionKey } from "../labels.ts";
  import ComposerBox from "./ComposerBox.svelte";
  import HintIcon from "#lib/shared/ui/HintIcon.svelte";
  import PermissionPicker from "./PermissionPicker.svelte";
  import SideThreadContext from "./SideThreadContext.svelte";

  let { main, error, class: className }: { main: ui.Thread; error?: string | undefined; class?: ClassValue } = $props();

  const overview = useOverview();
  const settings = useSettings();
  const worker = $derived(overview.worker(main.workerId));
  const project = $derived(overview.project(main.projectId));
  const away = $derived(main.nodeId ? awayReason(overview.computer(main.nodeId)) : undefined);
  const offer = useThreadModels(() => ({ thread: main, worker }));

  const saved = $derived(
    webDrafts.get(
      create(ui.ComposerDraftTargetSchema, {
        projectId: main.projectId,
        workspaceId: main.workspaceId,
        parentThreadId: main.id,
      }),
      draftLimits(settings),
    ),
  );

  const picked = $derived(offer.options.find((o) => o.model === saved.choices.model));
  const option = $derived(picked ?? offer.current);
  const effort = $derived(saved.choices.effort);
  const serviceTier = $derived(supportedServiceTier(option, saved.choices.serviceTier));
  const sentServiceTier = $derived(supportedServiceTier(option, saved.choices.serviceTier || main.serviceTier));

  const sentEffort = $derived(
    option && option.efforts.length > 0 ? (effort ?? effectiveEffort(option, main.effort)) : undefined,
  );

  // Your pick stays with this side thread's draft (leave and come back); unset = the main thread's mode.

  // Full access is picked again for a side thread, never taken over from the main thread.
  const fullAuto = $derived(fullAutoAvailable(main.provider, worker?.os));

  const mode = $derived(
    availablePermissionMode(
      saved.choices.permissionMode
        ? permissionKey(saved.choices.permissionMode)
        : inheritedMode(permissionKey(main.permissionMode)),
      fullAuto,
      main.provider,
    ),
  );

  const canFork = $derived(supportsSessionFork(main.provider));
  let fork = $state(true);
  let busy = $state(false);
  const clientRequestId = $derived(saved.requestId);

  // A side thread does not delegate to project roles: "@" offers files only.
  const sources = new MentionSources(() => ({ threadId: main.id }));

  const draft = $derived(saved.files);
  const href = $derived(`/threads/${encodeURIComponent(main.id)}`);
  const closed = $derived(main.status === "archived" || Boolean(main.deletedAt));

  function onkeydown(event: KeyboardEvent) {
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.isComposing ||
      busy ||
      document.querySelector("dialog[open], [popover]:popover-open")
    )
      return;
    event.preventDefault();
    void goto(href);
  }

  usePageTitle(() => [projectNameForTitle(project), main.title, "New side thread"]);
</script>

<svelte:window {onkeydown} />
<DraftPersistence draft={saved} />

<div class={["flex h-full min-w-0 flex-col", className]}>
  <TopBar description={away ? `Read-only. ${away}` : undefined}>
    <Crumb href={project ? (project.kind === "scratch" ? "/settings/threads" : projectHref(project.id)) : undefined}
      >{#snippet mark()}<ProjectMark
          name={project?.name ?? "?"}
          kind={project?.kind}
          color={project?.color}
          imageBase64={project?.imageBase64}
        />{/snippet}{project?.name ?? "Project"}</Crumb
    >
    <Crumb {href}>{main.title || "Untitled thread"}</Crumb>
    <Crumb>New side thread</Crumb>
    {#snippet actions()}
      <ButtonLink {href} size="sm" icon="arrow-left" aria-label="Back to main thread">Back</ButtonLink>
    {/snippet}
  </TopBar>
  <CenteredContent bottomClass="composer-bottom" class="grid max-w-(--chat-width) min-w-0 grid-cols-1 gap-8">
    <SideThreadContext {main} {worker} {project} />
    <form
      method="POST"
      action="?/createSideThread"
      class="grid min-w-0 grid-cols-1 gap-3 [anchor-name:--conversation-composer]"
      use:enhance={async ({ cancel, formData, controller }) => {
        if (busy || saved.preparing || closed || !option || draft.blocker) return cancel();
        const composer = saved;
        busy = true;
        composer.preparing = true;
        try {
          await prepareDraftForm(composer, formData);
        } catch {
          composer.preparing = false;
          busy = false;
          return cancel();
        }
        const outgoingRequestId = composer.requestId;
        const finish = watchDraftForm(composer, controller, () => (busy = false));
        return async ({ result, update }) => {
          try {
            if (result.type === "redirect" && composer.requestId === outgoingRequestId) composer.clear();
            if (controller.signal.aborted) return;
            if (result.type === "failure" && ![408, 502, 504].includes(result.status))
              composer.cancelSend(result.status === 409 || result.status === 404);
            if (result.type === "error" && result.status === 500) composer.cancelSend();
            await update({ reset: false });
          } finally {
            finish();
          }
        };
      }}
    >
      <input type="hidden" name="clientRequestId" value={clientRequestId} />
      <input
        type="hidden"
        name="composerContent"
        value={toJsonString(ui.ComposerDraftContentSchema, saved.outgoing())}
      />
      <input type="hidden" name="model" value={picked?.model ?? main.model} />
      <input type="hidden" name="effort" value={sentEffort ?? ""} />
      <input type="hidden" name="serviceTier" value={sentServiceTier} />
      <input type="hidden" name="permissionMode" value={mode} />
      <input type="hidden" name="fork" value={canFork && fork ? "on" : ""} />
      {#each draft.ids as id (id)}<input type="hidden" name="attachmentId" value={id} />{/each}
      {#if error}<Alert tone="error">{error}</Alert>{/if}
      <ComposerBox
        shell
        casualPlaceholder
        bind:value={saved.text}
        bind:mentions={saved.mentions}
        quoteKey={saved.quoteKey}
        {sources}
        {draft}
        sending={busy}
        readonly={saved.locked}
        disabled={busy || closed}
        canSend={Boolean(option) && !draft.blocker}
        autofocus
        label="Task for the side thread"
        sendLabel="Start side thread"
        blockedReason={closed
          ? "Reopen the main thread to start a side thread."
          : !option
            ? "The main thread's agent is unavailable."
            : undefined}
      >
        {#snippet drafts()}<DraftActions draft={saved} disabled={busy || closed} />{/snippet}
        {#snippet controls()}
          {#if option}
            <ModelControls
              adaptive
              unified={settings.tipsEnabled}
              permissionMode={mode}
              options={offer.options}
              bind:option={
                () => option,
                (next) => {
                  if (next) saved.choices = { ...saved.choices, model: next.model };
                }
              }
              bind:effort={() => effort, (next) => (saved.choices = { ...saved.choices, effort: next })}
              bind:serviceTier={
                () => serviceTier, (next) => (saved.choices = { ...saved.choices, serviceTier: next ?? "" })
              }
              inheritedServiceTier={main.serviceTier}
              showSpeed
              inherited={main.effort || undefined}
              workerId={main.workerId}
              class="flex-1 justify-end"
            >
              {#snippet permissions()}{@render permissionControl(true)}{/snippet}
            </ModelControls>
          {/if}
        {/snippet}
        {#snippet meta()}
          <div class="flex flex-wrap items-center gap-2">
            {#if canFork}
              <label class="flex min-w-0 items-center gap-2">
                <Switch
                  name="continueHistory"
                  label="Continue from the main thread's history"
                  description="The side thread starts from the main thread's last completed turn."
                  bind:checked={fork}
                />
                <span>Use main thread history</span>
              </label>
            {/if}
            {#if !closed && worker && !worker.online}<HintIcon
                warning
                label="Computer offline"
                text="This computer is offline. The side thread starts when it reconnects."
              />{/if}
            {#if !settings.tipsEnabled || !option}
              <div class="ml-auto flex max-w-full min-w-0">{@render permissionControl(Boolean(option))}</div>
            {/if}
          </div>
        {/snippet}
      </ComposerBox>
      <PendingDraft draft={saved} />
      <DraftMoveNotice draft={saved} />
    </form>
  </CenteredContent>
</div>

{#snippet permissionControl(compact: boolean)}
  <PermissionPicker
    {compact}
    provider={main.provider}
    value={mode}
    {fullAuto}
    onselect={(next) => (saved.choices = { ...saved.choices, permissionMode: PermissionMode[next] })}
    class={compact ? undefined : "-mr-1.5 shrink-0"}
  />
{/snippet}
