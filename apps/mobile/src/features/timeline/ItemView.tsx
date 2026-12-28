import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { ItemStatus } from "@canopy/contracts";
import { taskListOf } from "@canopy/domain/task-list";
import { ItemContent, useLazyItem } from "./item-content";
import { LazyItemContent } from "./LazyItemContent";
import type { ItemNode } from "./item-nodes";
import { styles, useColors } from "../../ui/theme";
import { AgentMessageView } from "./AgentMessageView";
import { ItemChildren } from "./ItemFrame";
import { AdvisorConsultationView } from "./items/AdvisorConsultationView";
import { ModelRequestAction } from "../models3d/ThreadModels";
import { TimelineRequestAction } from "../creative/TimelineActions";
import { AgentBusCallView } from "./items/AgentBusCallView";
import { BackgroundTaskView } from "./items/BackgroundTaskView";
import { ChecklistView } from "./items/ChecklistView";
import { CommandView } from "./items/CommandView";
import { FileChangeView } from "./items/FileChangeView";
import { InteractionPromptView } from "./items/InteractionPromptView";
import { ReasoningView } from "./items/ReasoningView";
import { CompactionView, ImageView, ModelChangeView, ProviderItemView } from "./items/RecordViews";
import { SubagentView } from "./items/SubagentView";
import { ToolCallView } from "./items/ToolCallView";
import { WebSearchView } from "./items/WebSearchView";
import { UserMessageView } from "./UserMessageView";
import { QuoteItem } from "../quotes/QuoteAction";
import { ImageGallery } from "../attachments/ImageGallery";
import { PublishedVideoView } from "../attachments/PublishedVideoView";
import { VisualView } from "../visuals/VisualView";

export { itemNodes, type ItemNode } from "./item-nodes";

const INLINE = new Set(["userMessage", "agentMessage", "reasoning", "contextCompaction", "modelChange"]);

function NestedItems({ nodes, turnEnded }: { nodes: readonly ItemNode[]; turnEnded: boolean }) {
  return nodes.map((node) => <ItemView key={node.item.itemId} node={node} turnEnded={turnEnded} />);
}

/**
 * One transcript item; every type has a view (web: ItemView). `turnEnded`: its turn is over, so an item still
 * marked in progress stops streaming.
 */
export function ItemView({ node, turnEnded = false }: { node: ItemNode; turnEnded?: boolean }) {
  const c = useColors();
  const { item, lazy } = useLazyItem(node.item);
  const content = item.content;
  const streaming = item.status === ItemStatus.IN_PROGRESS && !turnEnded;

  const nested = node.children.length ? <NestedItems nodes={node.children} turnEnded={turnEnded} /> : undefined;

  const inline = INLINE.has(content.case ?? "");
  // A subagent shows its work itself, between its prompt and result.
  const framed = inline || content.case === "subagent" ? undefined : nested;
  let view: ReactNode = null;

  switch (content.case) {
    case "userMessage":
      view = (
        <UserMessageView
          text={content.value.text}
          mentions={content.value.mentions}
          fromAgent={Boolean(content.value.authorAgentId)}
        />
      );
      break;
    case "agentMessage": {
      const completedAt = node.item.status === ItemStatus.COMPLETED ? node.completedAt : undefined;

      view = <AgentMessageView message={content.value} itemId={item.itemId} {...{ streaming, completedAt }} />;
      break;
    }

    case "reasoning":
      view = <ReasoningView reasoning={content.value} streaming={streaming} />;
      break;
    case "commandExecution":
      view = <CommandView command={content.value} status={item.status} streaming={streaming} />;
      break;
    case "fileChange":
      view = <FileChangeView change={content.value} status={item.status} />;
      break;
    case "toolCall":
      view = <ToolCallView call={content.value} status={item.status} streaming={streaming} />;
      break;
    case "webSearch":
      view = <WebSearchView search={content.value} status={item.status} />;
      break;
    case "plan":
      view = (
        <ChecklistView
          title={content.value.steps.length > 0 ? "Tasks" : "Plan"}
          text={content.value.text}
          steps={content.value.steps}
          status={item.status}
        />
      );
      break;
    case "todoList":
      view = <ChecklistView title="Tasks" steps={content.value.items} status={item.status} />;
      break;
    case "subagent":
      view = <SubagentView agent={content.value} status={item.status} nested={nested} />;
      break;
    case "backgroundTask":
      view = <BackgroundTaskView task={content.value} itemId={item.itemId} status={item.status} />;
      break;
    case "agentBusCall": {
      // update_tasks reads as the checklist it set, like the harnesses' own lists.
      const tasks = taskListOf(item);
      view = tasks ? (
        <ChecklistView title="Tasks" steps={tasks.steps} status={item.status} />
      ) : (
        <>
          <AgentBusCallView call={content.value} status={item.status} />
          {content.value.toolName === "show_model" && <ModelRequestAction itemId={item.itemId} />}
          {content.value.toolName === "show_timeline" && <TimelineRequestAction itemId={item.itemId} />}
        </>
      );
      break;
    }

    case "image":
      view = <ImageView image={content.value} status={item.status} />;
      break;
    case "imageGallery":
      view = <ImageGallery gallery={content.value} />;
      break;
    case "publishedVideo":
      view = <PublishedVideoView video={content.value} />;
      break;
    case "pluginProposal":
      view = <Text style={[styles.meta, { color: c.muted }]}>Review this plugin in Canopy web or Desktop.</Text>;
      break;
    case "visual":
      view = <VisualView visual={content.value} />;
      break;
    case "contextCompaction":
      view = <CompactionView compaction={content.value} status={item.status} turnEnded={turnEnded} />;
      break;
    case "modelChange":
      view = <ModelChangeView change={content.value} />;
      break;
    case "interactionPrompt":
      view = <InteractionPromptView prompt={content.value} status={item.status} />;
      break;
    case "advisorConsultation":
      view = <AdvisorConsultationView consultation={content.value} status={item.status} />;
      break;
    case "providerItem":
      view = <ProviderItemView item={content.value} status={item.status} />;
      break;
  }

  return (
    <QuoteItem.Provider value={item.itemId}>
      <View>
        <ItemContent.Provider value={lazy}>
          <ItemChildren.Provider value={framed}>{view}</ItemChildren.Provider>
          {lazy && (content.case === "userMessage" || content.case === "agentMessage") && (
            <LazyItemContent key={lazy.reference.sha256} {...lazy} subject="message" />
          )}
        </ItemContent.Provider>
        {nested && inline ? (
          <View style={{ marginTop: 4, gap: 4, borderLeftWidth: 2, borderColor: c.rule, paddingLeft: 12 }}>
            {nested}
          </View>
        ) : null}
      </View>
    </QuoteItem.Provider>
  );
}
