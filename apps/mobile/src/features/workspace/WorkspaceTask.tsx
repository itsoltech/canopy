import { ItemStatus } from "@canopy/contracts";
import { backgroundTitle, threadTaskItems } from "@canopy/domain/background-tasks";
import type { ThreadState } from "../threads/ThreadScreen";
import { BackgroundTaskStop } from "../threads/BackgroundTaskStop";
import { TextViewer } from "../viewers/TextViewer";
import { QuoteItem } from "../quotes/QuoteAction";
import { Notice } from "../../ui/components";

export function WorkspaceTask({ state, id }: { state: ThreadState; id: string }) {
  const item = threadTaskItems(state.snapshot).find((entry) => entry.item?.itemId === id)?.item;

  if (item?.content.case !== "backgroundTask")
    return <Notice>This task is outside the loaded history. Open Tasks to choose another task.</Notice>;
  const task = item.content.value;
  const running = item.status === ItemStatus.IN_PROGRESS;

  return (
    <QuoteItem.Provider value={item.itemId}>
      <TextViewer
        embedded
        text={task.output}
        streaming={running}
        blob={task.outputBlob}
        threadId={state.thread?.id ?? ""}
        label={backgroundTitle(task, "Task output")}
        onClose={() => undefined}
        extraActions={
          running && (
            <BackgroundTaskStop
              threadId={state.thread?.id ?? ""}
              itemId={item.itemId}
              disabled={state.home.away || state.worktreeRemoved || state.stream.connection !== "live"}
            />
          )
        }
      />
    </QuoteItem.Provider>
  );
}
