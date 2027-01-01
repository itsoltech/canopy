<script lang="ts">
  import type { Snippet } from "svelte";
  import { ItemStatus, type Item } from "@canopy/contracts";
  import AdvisorConsultationView from "./AdvisorConsultationView.svelte";
  import AgentBusCallView from "./AgentBusCallView.svelte";
  import AgentMessageView from "./AgentMessageView.svelte";
  import BackgroundTaskView from "./BackgroundTaskView.svelte";
  import ChecklistView from "./ChecklistView.svelte";
  import CommandView from "./CommandView.svelte";
  import { modelChangeLabel } from "@canopy/domain/model-name";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import TimelineDivider from "./TimelineDivider.svelte";
  import CompactionView from "./CompactionView.svelte";
  import FileChangeView from "./FileChangeView.svelte";
  import ImageView from "./ImageView.svelte";
  import InteractionPromptView from "./InteractionPromptView.svelte";
  import ProviderItemView from "./ProviderItemView.svelte";
  import ReasoningView from "./ReasoningView.svelte";
  import SubagentView from "./SubagentView.svelte";
  import ToolCallView from "./ToolCallView.svelte";
  import UserMessageView from "./UserMessageView.svelte";
  import WebSearchView from "./WebSearchView.svelte";
  import VisualView from "#lib/features/visuals/VisualView.svelte";
  import { provideItemChildren } from "./item-context.ts";
  import { provideThreadFileLinks } from "#lib/features/files/file-links.svelte.ts";
  import { useThreadDirectory } from "../../thread-directory.ts";
  import LazyItemContent from "./LazyItemContent.svelte";
  import { useLazyContent } from "./lazy-content.ts";
  import ImageGallery from "#lib/features/attachments/ImageGallery.svelte";
  import { modelViewOf } from "@canopy/domain/model-view";
  import { timelineViewOf } from "@canopy/domain/timeline-view";
  import { useCreativePanel } from "#lib/features/files/creative/creative-panel.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import MessageModel from "./MessageModel.svelte";
  import { taskListOf } from "@canopy/domain/task-list";
  import PublishedVideoView from "#lib/features/attachments/PublishedVideoView.svelte";
  import PluginProposalCard from "#lib/features/plugins/proposals/PluginProposalCard.svelte";

  /**
   * One transcript item (docs/transcript.md); every type has a view. `nested` = its child items.
   * `turnEnded`: show the full text or output even if the item is still marked in progress.
   */
  let { item, nested, turnEnded = false }: { item: Item; nested?: Snippet | undefined; turnEnded?: boolean } = $props();
  const content = $derived(item.content);

  // update_tasks reads as the checklist it set, like the harnesses' own lists.
  const busTasks = $derived(content.case === "agentBusCall" ? taskListOf(item) : undefined);
  const directory = useThreadDirectory();
  const model = $derived(modelViewOf(item));
  const creative = useCreativePanel();
  const timeline = $derived(timelineViewOf(item));

  provideThreadFileLinks(
    () => directory.currentId || undefined,
    () => item.itemId,
  );

  const streaming = $derived(item.status === ItemStatus.IN_PROGRESS && !turnEnded);
  const lazy = useLazyContent();
  const lazyContent = $derived(lazy());

  const inlineChildren = $derived(
    ["userMessage", "agentMessage", "reasoning", "contextCompaction", "modelChange"].includes(content.case ?? ""),
  );

  provideItemChildren(() => (content.case === "subagent" || inlineChildren ? undefined : nested));
</script>

{#if content.case === "userMessage"}
  <UserMessageView message={content.value} itemId={item.itemId} />
{:else if content.case === "agentMessage"}
  <AgentMessageView message={content.value} itemId={item.itemId} {streaming} />
{:else if content.case === "reasoning"}
  <ReasoningView reasoning={content.value} {streaming} />
{:else if content.case === "commandExecution"}
  <CommandView command={content.value} status={item.status} {streaming} />
{:else if content.case === "fileChange"}
  <FileChangeView change={content.value} status={item.status} />
{:else if content.case === "toolCall"}
  <ToolCallView call={content.value} status={item.status} {streaming} />
{:else if content.case === "webSearch"}
  <WebSearchView search={content.value} status={item.status} />
{:else if content.case === "plan"}
  <ChecklistView
    title={content.value.steps.length > 0 ? "Tasks" : "Plan"}
    text={content.value.text}
    steps={content.value.steps}
    status={item.status}
  />
{:else if content.case === "todoList"}
  <ChecklistView title="Tasks" steps={content.value.items} status={item.status} />
{:else if content.case === "subagent"}
  <SubagentView agent={content.value} status={item.status} {nested} />
{:else if content.case === "backgroundTask"}
  <BackgroundTaskView task={content.value} itemId={item.itemId} status={item.status} />
{:else if content.case === "agentBusCall" && busTasks}
  <ChecklistView title="Tasks" steps={busTasks.steps} status={item.status} />
{:else if model && directory.item?.(item.itemId) === item}
  <MessageModel path={model.path} itemId={item.itemId} command={model} />
{:else if timeline && creative && directory.item?.(item.itemId) === item}
  {@const command = timeline}
  <div class="my-1 flex min-w-0 items-center gap-2">
    <Button size="sm" icon="play" data-open-creative onclick={() => creative().open(command)}>Open timeline</Button>
    <span class="truncate text-sm text-muted sm:text-xs" title={timeline.path}>{timeline.path}</span>
  </div>
{:else if content.case === "agentBusCall"}
  <AgentBusCallView call={content.value} status={item.status} />
{:else if content.case === "image"}
  <ImageView image={content.value} status={item.status} />
{:else if content.case === "imageGallery"}
  <ImageGallery gallery={content.value} />
{:else if content.case === "publishedVideo"}
  <PublishedVideoView video={content.value} />
{:else if content.case === "pluginProposal" && content.value.attachment}
  <PluginProposalCard attachment={content.value.attachment} />
{:else if content.case === "contextCompaction"}
  <CompactionView compaction={content.value} status={item.status} {turnEnded} />
{:else if content.case === "modelChange"}
  {#if content.value.contextDetails}
    {@const change = content.value}
    <Disclosure
      remember="model-change"
      align="center"
      class="mx-auto max-w-full min-w-0 py-1 text-sm/5 text-muted sm:text-xs/5"
      summaryClass="mx-auto min-h-8 w-fit max-w-full items-center px-2 text-center wrap-anywhere pointer-coarse:min-h-11"
    >
      {#snippet summary()}{modelChangeLabel(change)}{/snippet}
      <p class="mt-1 px-2 wrap-anywhere whitespace-pre-wrap">{change.contextDetails}</p>
    </Disclosure>
  {:else}
    <TimelineDivider>{modelChangeLabel(content.value)}</TimelineDivider>
  {/if}
{:else if content.case === "interactionPrompt"}
  <InteractionPromptView prompt={content.value} status={item.status} />
{:else if content.case === "visual"}
  <VisualView visual={content.value} threadId={directory.currentId} itemId={item.itemId} />
{:else if content.case === "advisorConsultation"}
  <AdvisorConsultationView consultation={content.value} status={item.status} />
{:else if content.case === "providerItem"}
  <ProviderItemView item={content.value} status={item.status} />
{/if}

{#if lazyContent && (content.case === "userMessage" || content.case === "agentMessage")}
  {#key lazyContent.reference.sha256}
    <LazyItemContent {...lazyContent} subject="message" />
  {/key}
{/if}

{#if nested && inlineChildren}
  <div class="mt-1 grid gap-1 border-l-2 border-zinc-950/5 pl-3 dark:border-white/10">{@render nested()}</div>
{/if}
