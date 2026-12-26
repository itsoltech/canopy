<script lang="ts">
  import { PermissionMode, type ui } from "@canopy/contracts";
  import { supportsThreadPermission } from "@canopy/domain/harnesses";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import MenuCheckItem from "#lib/shared/ui/MenuCheckItem.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import MenuSeparator from "#lib/shared/ui/MenuSeparator.svelte";
  import { reusedSchedule } from "../follow-up.ts";
  import {
    earlierRequests,
    instructionLimit,
    messageProblem,
    type ReuseDraft,
    type ReuseTarget,
  } from "../reuse-message.ts";
  import { useThreadDirectory } from "../thread-directory.ts";
  import type { ThreadPageActions } from "../thread-page-actions.svelte.ts";
  import { threadViews } from "../thread-views.ts";
  import { openTurnEditor } from "../turn-editor-seed.ts";
  import ReviewInstructions from "./ReviewInstructions.svelte";
  import SaveTemplateDialog from "./SaveTemplateDialog.svelte";

  let {
    thread,
    turnId,
    actions,
    prompt,
    onskill,
    frequency,
  }: {
    thread: ui.Thread;
    turnId: string;
    actions: ThreadPageActions;
    prompt: string | undefined;
    onskill: (() => void) | undefined;
    frequency: "daily" | "weekly";
  } = $props();

  const gateway = useGatewayCapabilities();
  const settings = useSettings();
  const directory = useThreadDirectory();
  const scope = $derived(gateway?.clientPreferencesScope);
  let open = $state(false);
  let combine = $state(false);
  let draft = $state.raw<ReuseDraft>();

  // The menu mounts its contents on demand. Keep this lazy so closed rows never scan the thread.
  const history = $derived.by(() => {
    if (!prompt || directory.currentId !== thread.id) return;
    const view = threadViews.peek(thread.id)?.view;

    if (view?.thread?.id !== thread.id || view.connection !== "live") return;

    return { earlier: earlierRequests(view, turnId), partial: view.hasMore };
  });

  const canSchedule = $derived(
    actions.canSchedule &&
      !actions.scheduling &&
      gateway?.methods?.includes("CreateSchedule") &&
      gateway.methods.includes("PreviewSchedule"),
  );

  const canCreateBot = $derived(
    settings.moduleEnabled("bots") &&
      gateway?.supports("/bots") &&
      gateway.methods?.includes("CreateBot") &&
      gateway.methods.includes("ListProviderInstances"),
  );

  // Workflows send with Ask permissions and can address threads on this gateway only.
  const canAutomate = $derived(
    !thread.nodeId &&
      !thread.sandboxProfile &&
      supportsThreadPermission(thread.provider, PermissionMode.ASK) &&
      gateway?.confirms("/automations"),
  );

  const allowed = $derived({ template: true, schedule: canSchedule, bot: canCreateBot, automation: canAutomate });

  function active() {
    return directory.currentId === thread.id && actions.canReuseMessage(turnId);
  }

  // Never apply instructions from a closed thread, a different gateway or a replaced owner message.
  $effect.pre(() => {
    if (
      draft &&
      (!active() ||
        draft.scope !== scope ||
        draft.threadId !== thread.id ||
        draft.turnId !== turnId ||
        draft.current !== prompt)
    )
      draft = undefined;
  });

  function use(target: ReuseTarget, message: string) {
    if (
      !scope ||
      !active() ||
      !allowed[target] ||
      target === "template" ||
      !message ||
      messageProblem(message, instructionLimit(target))
    )
      return false;

    if (target === "schedule") actions.prepareSchedule(reusedSchedule(message, frequency));
    else void openTurnEditor({ editor: target, scope, threadId: thread.id, prompt: message });

    return true;
  }

  function choose(target: ReuseTarget) {
    if (!prompt || !scope || !allowed[target] || !active()) return;
    const earlier = history?.earlier ?? [];

    if (combine && !earlier.length) return;
    const limit = instructionLimit(target);

    // Each destination already lets the owner edit a single message before saving.
    if (target !== "template" && !combine && (!limit || prompt.length <= limit)) {
      use(target, prompt);

      return;
    }

    draft = {
      target,
      threadId: thread.id,
      turnId,
      scope,
      current: prompt,
      earlier,
      partial: history?.partial ?? false,
      combine,
    };
  }
</script>

<DropdownMenu
  label="Use again"
  bind:open={
    () => open,
    (value) => {
      if (value) combine = false;
      open = value;
    }
  }
  sheet
  class="w-72"
>
  {#snippet trigger(props)}
    <Button {...props} variant="ghost" size="sm">Use again <Icon name="chevron-down" size="sm" /></Button>
  {/snippet}
  {#if history && (history.earlier.length || history.partial)}
    <MenuCheckItem
      type="checkbox"
      checked={combine}
      disabled={!history.earlier.length}
      description={history.earlier.length
        ? `Review ${(history.earlier.length + 1).toLocaleString()} of your ${history.partial ? "loaded " : ""}messages up to this reply.`
        : "Load older messages to check for more."}
      onselect={() => (combine = !combine)}>Include earlier messages</MenuCheckItem
    >
    <MenuSeparator />
  {/if}
  {#if prompt}
    <MenuItem icon="document-text" description="Keep instructions on this device." onselect={() => choose("template")}>
      Save as template
    </MenuItem>
  {/if}
  {#if prompt && canSchedule}
    <MenuItem icon="clock" description="Repeat the task in this thread." onselect={() => choose("schedule")}
      >Schedule</MenuItem
    >
  {/if}
  {#if prompt && canCreateBot}
    <MenuItem
      icon="chat-bubble-left-right"
      description="Set standing instructions for a bot."
      onselect={() => choose("bot")}>Create a bot</MenuItem
    >
  {/if}
  {#if prompt && canAutomate}
    <MenuItem icon="bolt" description="Prepare a paused workflow for this thread." onselect={() => choose("automation")}
      >Create automation</MenuItem
    >
  {/if}
  {#if onskill}
    {#if prompt}<MenuSeparator />{/if}
    <MenuItem
      icon="sparkles"
      description="Ask the agent to draft a procedure from the whole thread."
      onselect={onskill}
    >
      Save as skill
    </MenuItem>
  {/if}
</DropdownMenu>

{#if draft}
  {@const target = draft.target}
  {#if target === "template"}
    <SaveTemplateDialog {draft} onclose={() => (draft = undefined)} />
  {:else}
    <ReviewInstructions
      {draft}
      disabled={!allowed[target]}
      onuse={(message) => use(target, message)}
      onclose={() => (draft = undefined)}
    />
  {/if}
{/if}
