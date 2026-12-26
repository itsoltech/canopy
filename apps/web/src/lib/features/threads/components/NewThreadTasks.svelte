<script lang="ts">
  import { tips } from "@canopy/client-state/discovery/tips";
  import { slackSummaryRequest } from "../follow-up.ts";
  import { draftRequest, newThreadDraftTasks } from "../new-thread-draft-tasks.ts";
  import { AgentTool, type Mention, type ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import type { DraftFile } from "#lib/features/attachments/draft.svelte.ts";
  import { useFileIntake } from "#lib/features/attachments/file-intake.svelte.ts";
  import type { missingMaterial } from "#lib/features/explore/example-input.ts";
  import { useConnectorAccounts } from "#lib/features/connectors/accounts.svelte.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { hasGitHubRepository, useGitHubStatus } from "#lib/features/explore/github.svelte.ts";
  import { asksAboutCapabilities } from "#lib/features/explore/intent.ts";
  import { asksForMessageCheck } from "#lib/features/explore/message-check.ts";
  import PlanCheckLink from "#lib/features/explore/PlanCheckLink.svelte";
  import TipMenu from "#lib/features/explore/TipMenu.svelte";
  import { findTask, searchTasks, taskHref } from "#lib/features/explore/catalog.ts";
  import { taskConnectorGranted, taskToolReady } from "#lib/features/onboarding/task-access.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import { rise } from "#lib/shared/ui/motion.ts";
  import TextLink from "#lib/shared/ui/TextLink.svelte";

  let {
    project,
    worker,
    suggest,
    prompt,
    mentions,
    missingInput,
    files,
    oninsert,
    ondisabled,
    class: className,
  }: {
    project: ui.Project | undefined;
    worker: ui.Worker | undefined;
    suggest: boolean;
    prompt: string;
    mentions: readonly Mention[];
    missingInput: ReturnType<typeof missingMaterial>;
    files: readonly DraftFile[];
    oninsert: ((message: string) => void) | undefined;
    ondisabled: () => void;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  const settings = useSettings();
  const intake = useFileIntake();
  let picker = $state<HTMLInputElement>();
  const capabilities = useGatewayCapabilities();
  const exploreId = $props.id();
  const projectId = $derived(project?.kind === "project" ? project.id : undefined);
  const library = $derived(projectId ? `/explore?project=${encodeURIComponent(projectId)}` : "/explore");

  const enabled = $derived(
    settings.tipsEnabled && devicePreferences.viewLoaded && devicePreferences.view.taskSuggestions,
  );

  const visible = $derived(enabled && suggest);
  const request = $derived(enabled && !suggest && !missingInput ? draftRequest(prompt, mentions) : undefined);
  const actions = $derived(request !== undefined && oninsert ? newThreadDraftTasks(request, mentions, files) : []);

  const plainRequest = $derived(!mentions.length && !files.length && request && !actions.length ? request : "");

  // A grant belongs to the project on this gateway, including the separate No project scope.
  const localAccess = $derived(
    overview.connection === "live" &&
      !!project &&
      !project.nodeId &&
      !!worker &&
      !worker.nodeId &&
      capabilities?.supportsMethod("ListConnectors") !== false,
  );

  const checkSlack = $derived(
    !!request && !actions.length && localAccess && !/^https?:\/\//i.test(request) && slackSummaryRequest(request),
  );

  const connectors = useConnectorAccounts(() => ((visible || checkSlack) && localAccess ? "all" : undefined));

  const github = useGitHubStatus(() =>
    Boolean(
      visible &&
      overview.connection === "live" &&
      projectId &&
      project &&
      !project.nodeId &&
      !worker?.nodeId &&
      hasGitHubRepository(project),
    ),
  );

  const slackGranted = $derived(
    !connectors.error &&
      connectors.accounts.some(
        (account) => account.connectorType === "slack" && project && taskConnectorGranted(account, project),
      ),
  );

  const suggestion = $derived.by<"plan" | { href: string; label: string } | undefined>(() => {
    if (!enabled || visible || missingInput || actions.length) return;

    if (asksAboutCapabilities(prompt))
      return {
        href: projectId ? `/explore?help=1&project=${encodeURIComponent(projectId)}` : "/explore?help=1",
        label: "See what’s available",
      };

    if (plainRequest && asksForMessageCheck(plainRequest)) return "plan";

    if (checkSlack && !connectors.loading && !slackGranted)
      return { href: taskHref("slack-summary", projectId), label: "Check Slack access" };

    if (plainRequest.length < 5 || plainRequest.length > 180 || /[\n\r]/.test(plainRequest)) return;
    const [match] = searchTasks(plainRequest);

    if (match && match.message !== plainRequest) return { href: taskHref(match.id, projectId), label: "See example" };
  });

  const tasks = $derived.by(() => {
    const ids: string[] = [];
    const repository = project?.workspaces.some((item) => item.gitOrigin);

    if (projectId) ids.push(repository ? "codebase" : "weekly-summary");

    if (slackGranted) ids.push("slack-summary");

    if (github() === "connected") ids.push("review-pr");

    if (worker && taskToolReady(worker, AgentTool.BROWSER)) ids.push("browser");

    if (overview.workers.filter((item) => item.online && !item.revokedAt).length > 1) ids.push("other-computer");

    if (projectId && repository) ids.push("weekly-summary", "bug-report");
    else if (projectId) ids.push("organize-files");

    ids.push("email", "compare-documents", "prepare-meeting");

    return ids.flatMap((id) => findTask(id) ?? []).slice(0, 3);
  });

  function dismiss() {
    devicePreferences.setView({ taskSuggestions: false });
    document.getElementById(exploreId)?.focus({ preventScroll: true });
  }

  const grid = "grid min-w-0 gap-2 @2xl:grid-cols-3";
  const choice = "min-w-0 pointer-coarse:min-h-12";
</script>

{#snippet label(text: string)}
  <span class="min-w-0 text-center text-balance wrap-anywhere whitespace-normal">{text}</span>
{/snippet}

{#if settings.tipsEnabled || missingInput}
  <div class={["@container grid min-w-0 gap-2", className]}>
    {#if settings.tipsEnabled || (missingInput?.files && oninsert)}
      <div
        class="flex min-h-8 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm/5 sm:text-(length:--type-compact)/5"
      >
        {#if settings.tipsEnabled}
          <TextLink id={exploreId} href={library} class="inline-flex items-center pointer-coarse:min-h-12">
            Explore Canopy
          </TextLink>
        {/if}
        {#if missingInput?.files && oninsert}
          <Button data-guide="draft-files" size="sm" icon="paper-clip" onclick={() => picker?.click()}
            >Attach files</Button
          >
          <input
            bind:this={picker}
            type="file"
            multiple
            hidden
            onchange={(event) => {
              const input = event.currentTarget;

              if (input.files?.length) intake?.target?.files([...input.files], "paste");
              input.value = "";
            }}
          />
        {:else if visible || actions.length || suggestion}
          <div class="flex min-w-0 items-center gap-2">
            {#if actions.length}
              <span id="{exploreId}-insert" class="text-muted">Add to draft</span>
            {:else if suggestion === "plan"}
              <PlanCheckLink request={plainRequest} project={project?.id} />
            {:else if suggestion}
              <TextLink href={suggestion.href}>{suggestion.label}</TextLink>
            {/if}
            <TipMenu hideLabel={tips.hideTasks} onhide={dismiss} {ondisabled} />
          </div>
        {/if}
      </div>
    {/if}
    {#if missingInput}
      <p
        data-guide="draft-material"
        role="status"
        class={["text-sm/5 text-muted", enabled && "col-start-1 row-start-2"]}
      >
        {missingInput.hint}
      </p>
    {/if}
    {#if actions.length}
      <div role="group" aria-labelledby="{exploreId}-insert" class={grid} in:rise>
        {#each actions as action (action.label)}
          <Button size="sm" class={choice} onclick={() => oninsert?.(request ? `\n${action.message}` : action.message)}>
            {@render label(action.label)}
          </Button>
        {/each}
      </div>
    {:else if enabled}
      <!-- Keep the centered editor still when typing or when an assigned issue arrives. -->
      <nav
        aria-label="Suggested tasks"
        class={[grid, "col-start-1 row-start-2", !visible && "invisible"]}
        inert={!visible}
      >
        {#each tasks as task (task.id)}
          <ButtonLink href={taskHref(task.id, projectId)} size="sm" class={choice}>
            {@render label(task.title)}
          </ButtonLink>
        {/each}
      </nav>
    {/if}
  </div>
{/if}
