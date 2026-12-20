import { create, toBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { RangeSourceStore } from "../computers/range-source.ts";
import { runDatabase } from "../database-runner.ts";
import { runningTaskPage } from "../store/running-task-page.ts";

function taskUpdate(items: ui.TimelineItem[], reset: boolean, hasMore: boolean) {
  return create(ui.ThreadUpdateSchema, { change: { case: "runningTasks", value: { items, reset, hasMore } } });
}

/** Read after the history checkpoint. The ordinary sequence replay covers changes during this read. */
export async function* sequenceTasks(store: RangeSourceStore, thread: string, signal: AbortSignal) {
  let after = "";
  let reset = true;

  do {
    if (signal.aborted) return;
    const page = await runDatabase(store.runtime, runningTaskPage(store.owner, thread, after));
    let items: ui.TimelineItem[] = [];
    let bytes = 0;

    for (const item of page.items) {
      const size = toBinary(ui.TimelineItemSchema, item).length + 8;

      if (items.length && bytes + size > 60 * 1024) {
        yield taskUpdate(items, reset, true);
        reset = false;
        items = [];
        bytes = 0;
      }

      items.push(item);
      bytes += size;
    }

    after = page.next;
    yield taskUpdate(items, reset, !!after);
    reset = false;
  } while (after);
}
