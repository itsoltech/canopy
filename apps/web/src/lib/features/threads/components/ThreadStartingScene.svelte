<script lang="ts">
  import { hasComposerContent } from "@canopy/domain/composer-drafts";
  import { pendingShortcuts } from "@canopy/client-state/message-ranges";
  import { untrack } from "svelte";
  import type { ThreadCreation } from "../thread-creation.svelte.ts";
  import type { FeedScrollMemory } from "#lib/shared/ui/virtual/feed-scroll-memory.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import FailureDetails from "#lib/features/failures/FailureDetails.svelte";
  import { useShell } from "#lib/features/navigation/shell.ts";
  import { SummaryLayout } from "../summary/summary-layout.svelte.ts";
  import { formatTime } from "#lib/shared/format.ts";
  import UserMessageView from "./items/UserMessageView.svelte";
  import ThreadPreparation from "./ThreadPreparation.svelte";
  import ThreadStartingComposer from "./ThreadStartingComposer.svelte";
  import ThreadDay from "./ThreadDay.svelte";
  import MessageActionRow from "./MessageActionRow.svelte";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import WorkspaceTabs from "#lib/features/workspace/WorkspaceTabs.svelte";
  import WorkspacePanelActions from "#lib/features/workspace/WorkspacePanelActions.svelte";
  import ProjectMark from "#lib/shared/ui/ProjectMark.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import VirtualFeed from "#lib/shared/ui/virtual/VirtualFeed.svelte";

  let { job }: { job: ThreadCreation } = $props();
  const overview = useOverview();
  const shell = useShell();
  const snapshot = $derived(job.snapshot);

  const shortcuts = $derived(
    job.playfulMode && job.content ? pendingShortcuts(job.content.text, job.content) : undefined,
  );

  const project = $derived(overview.projectChoice(snapshot?.projectId ?? ""));

  const home = $derived.by(() => {
    if (!snapshot?.projectId) return "/threads/new";
    const placement = new URLSearchParams({ project: snapshot.projectId });

    if (snapshot.workspaceId) placement.set("workspace", snapshot.workspaceId);

    return `/threads/new?${placement}`;
  });

  const rows = ["creation:start", "creation:input"];
  let rem = $state(16);
  let feed = $state<{ savePosition(): void }>();

  $effect(() => {
    const current = job;
    const capture = () => feed?.savePosition();
    current.capture = capture;

    return () => {
      capture();

      if (current.capture === capture) current.capture = undefined;
    };
  });

  const summary = new SummaryLayout({
    get rem() {
      return rem;
    },
    get threadAreaWidth() {
      return shell.workspaceWidth ?? 0;
    },
  });

  // The parent clears its handoff prop before the outgoing feed flushes during teardown.
  const currentJob = untrack(() => job);

  const scrollMemory: FeedScrollMemory = {
    initial: currentJob.scroll,
    save: (position) => {
      currentJob.scroll = position;
    },
  };

  const failureDetails = $derived(
    [
      ...new Set([
        ...(snapshot?.steps.filter((step) => step.status === "failed").map((step) => step.detail) ?? []),
        snapshot?.error ?? "",
      ]),
    ].filter(Boolean),
  );

  // A lost response can mark any step as failed, even while the gateway continues the same request.
  const unconfirmed = $derived(Boolean(snapshot?.error && !snapshot.preparationRejected && !job.retryable));

  const nextStep = $derived.by(() => {
    if (job.unavailable) return "Canopy lost track of this request. Check Threads before sending again.";

    if (unconfirmed) return "Check Threads before sending the same message again.";

    if (!snapshot?.error)
      return "Canopy is checking whether the thread started. Wait for confirmation before sending again.";

    switch (snapshot.steps.find((step) => step.status === "failed")?.step) {
      case "check_workspace":
        return "Check that the computer is online and Canopy can open the project directory.";
      case "fetch_remote":
        return "Check the branch name and repository access on the selected computer.";
      case "create_worktree":
        return "Check the branch name and whether Canopy can write to the project directory.";
      default:
        return "Review the message and attachments before trying again.";
    }
  });
</script>

<div class="relative flex h-full min-h-0 min-w-0 flex-col bg-surface">
  <span class="pointer-events-none invisible absolute w-[1rem]" bind:clientWidth={rem}></span>
  <TopBar>
    <Crumb markOnly href={home}
      >{#snippet mark()}<ProjectMark
          name={project?.name ?? "?"}
          kind={project?.kind}
          color={project?.color}
          imageBase64={project?.imageBase64}
        />{/snippet}{project?.name ?? "Project"}</Crumb
    >
    {#snippet workspace()}<WorkspaceTabs title="Starting thread" />{/snippet}
    {#snippet actions()}
      <IconButton disabled size="sm" icon="ellipsis-horizontal" label="Thread actions" class="max-sm:hidden" />
      <WorkspacePanelActions />
    {/snippet}
  </TopBar>
  <div class="relative min-h-0 flex-1">
    <div
      id="workspace-content"
      role="tabpanel"
      aria-label="Thread"
      class="absolute inset-0 min-h-0 pl-(--chat-area-start) [--chat-area-start:0px] md:[--chat-area-start:--spacing(9)]"
      style:--sidebar-width={shell.sidebar?.cssWidth}
      data-chat-placement
      data-chat-card={summary.card || undefined}
    >
      <span
        aria-hidden="true"
        class="pointer-events-none invisible absolute h-px w-(--chat-area-start)"
        bind:borderBoxSize={summary.railSize}
      ></span>
      <VirtualFeed
        bind:this={feed}
        {rows}
        {scrollMemory}
        key={(row) => row}
        group={(row) => row}
        estimate={(group) => (group === "creation:start" ? 36 : 300)}
        label="Timeline"
        footerFit={{ fold: "open", margin: 40 }}
      >
        {#snippet row(key: string)}
          {#if key === "creation:start"}<div class="pb-1"><ThreadDay at={job.at} /></div>
          {:else}
            <div class="pb-3" data-creation-input>
              {#if job.content && hasComposerContent(job.content)}
                <UserMessageView
                  {shortcuts}
                  message={{
                    text: job.content.text,
                    mentions: job.content.mentions,
                    attachments: [],
                    authorAgentId: "",
                  }}
                  files={job.content.attachments}
                  quotes={job.content.quotes}
                />
                <MessageActionRow class="justify-end"
                  ><CopyButton text={job.content.text} label="Copy message" /><time
                    class="shrink-0 pl-1.5 text-zinc-500 tabular-nums dark:text-zinc-400">{formatTime(job.at)}</time
                  ></MessageActionRow
                >
              {/if}
              {#if snapshot && !job.unavailable}<div class="mt-3">
                  <ThreadPreparation
                    steps={snapshot.steps}
                    done={snapshot.done}
                    failed={Boolean(snapshot.error)}
                    {unconfirmed}
                  />
                </div>{/if}
              {#if snapshot?.error || job.notice}
                <div
                  class="mt-3 grid justify-items-start gap-2 text-sm/5 text-zinc-600 sm:text-xs/5 dark:text-zinc-400"
                >
                  <p role="status" class="text-pretty">{nextStep}</p>
                  {#if snapshot?.error}<Disclosure
                      >{#snippet summary()}Show details{/snippet}
                      <FailureDetails
                        message={failureDetails.join("\n\n")}
                        code=""
                        source=""
                        class="mt-1"
                      /></Disclosure
                    >{/if}
                  <div class="flex flex-wrap gap-2">
                    {#if job.hasDraft}<ButtonLink href={home} size="sm">Return to draft</ButtonLink>{/if}
                    {#if !snapshot?.done}<Button variant="ghost" size="sm" onclick={() => void job.refresh()}
                        >Check progress</Button
                      >{/if}
                  </div>
                </div>
              {/if}
            </div>
          {/if}
        {/snippet}
        {#snippet footer()}<ThreadStartingComposer {job} />{/snippet}
      </VirtualFeed>
    </div>
  </div>
</div>
