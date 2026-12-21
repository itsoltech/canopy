import { useLayoutEffect } from "react";
import { workState } from "@canopy/domain/thread-activity";
import { useOverview } from "../../state/overview";
import { useVisibility } from "../../ui/viewport";
import type { ThreadState } from "./ThreadScreen";

/** Only the focused, caught-up reader can admit work. Draft edits never publish React state here. */
export function useThreadReading(state: ThreadState) {
  const { warming } = useOverview();
  const { id, view, draft, snapshot, threadVisible, stream, history, busy, rewind, previewActivity } = state;
  const visible = useVisibility();

  const ready =
    visible &&
    threadVisible &&
    stream.connection === "live" &&
    !history.loading &&
    !busy &&
    !rewind.busy &&
    !previewActivity &&
    snapshot?.thread &&
    workState(snapshot.thread) === "idle";

  const cursor = ready ? snapshot.syncCursor : undefined;

  useLayoutEffect(() => {
    if (!warming || !cursor) return;

    const leave = warming.reading(id, view);
    // Publishing an unchanged draft also notifies subscribers. Only actual edits interrupt a read.
    let content = draft.value.current;
    let files = draft.files.current;

    const unsubscribe = draft.subscribe(() => {
      if (content === draft.value.current && files === draft.files.current) return;
      content = draft.value.current;
      files = draft.files.current;
      warming.yieldToNavigation();
    });

    return () => {
      unsubscribe();
      leave();
    };
  }, [warming, id, view, draft, cursor]);

  return cursor ? warming : undefined;
}
