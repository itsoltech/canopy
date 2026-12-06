import { useEffect, useRef, useState } from "react";
import type { useFollowingList } from "../../ui/useFollowingList";
import type { RoomRow } from "./room-rows";

/** How long a revealed message stays marked. */
const MARK_MS = 1600;

/** A list that has not measured the target yet gets a few approximations before it gives up. */
const RETRIES = 4;
const RETRY_MS = 90;

/** The view that contains a found message normally renders at once; without it the link is reported unavailable. */
const RENDER_MS = 1500;

/**
 * Follows a link to a message: one in the loaded rows scrolls into the middle and is marked for a moment; an
 * older one is first looked up through `find`, which loads history until it is there. `missing`: the last link
 * led nowhere. An empty id returns to the latest message.
 */
export function useRoomJump(
  rows: readonly RoomRow[],
  following: ReturnType<typeof useFollowingList<RoomRow>>,
  find: (entryId: string) => Promise<boolean>,
) {
  const [marked, setMarked] = useState("");
  const [missing, setMissing] = useState(false);
  const latest = useRef(rows);
  const rendered = useRef<(() => void)[]>([]);
  const run = useRef(0);
  const target = useRef("");
  const attempts = useRef(0);
  const retry = useRef<ReturnType<typeof setTimeout>>(undefined);
  const fade = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    latest.current = rows;

    for (const resolve of rendered.current.splice(0)) resolve();
  }, [rows]);

  useEffect(
    () => () => {
      clearTimeout(retry.current);
      clearTimeout(fade.current);
    },
    [],
  );

  const loaded = (id: string) => latest.current.some((row) => row.id === id);

  const nextRender = () =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, RENDER_MS);

      rendered.current.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });

  function scroll(id: string) {
    const index = latest.current.findIndex((row) => row.id === id);

    if (index < 0) return;
    // An animated move the feed makes itself: following the end must not pull it back.
    following.reader.seek(true);
    following.list.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
  }

  async function open(id: string) {
    const current = ++run.current;
    clearTimeout(retry.current);
    target.current = "";
    attempts.current = 0;
    setMissing(false);

    if (!id) {
      following.showLatest();

      return;
    }

    if (!loaded(id)) {
      const found = await find(id).catch(() => false);

      if (current !== run.current) return;

      if (found && !loaded(id)) await nextRender();

      if (current !== run.current) return;

      if (!loaded(id)) {
        setMissing(true);

        return;
      }
    }

    target.current = id;
    scroll(id);
    setMarked(id);
    clearTimeout(fade.current);
    fade.current = setTimeout(() => setMarked(""), MARK_MS);
  }

  /** FlatList has no layout for a row it has not rendered: move near it, then ask again. */
  function failed({ index, averageItemLength }: { index: number; averageItemLength: number }) {
    following.list.current?.scrollToOffset({ offset: Math.max(0, averageItemLength * index), animated: false });
    const id = target.current;

    if (!id) return;
    clearTimeout(retry.current);

    if (++attempts.current > RETRIES) {
      target.current = "";

      return;
    }

    retry.current = setTimeout(() => scroll(id), RETRY_MS);
  }

  return { marked, missing, open, failed, dismiss: () => setMissing(false) };
}
