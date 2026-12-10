import { useState } from "react";
import type { ui } from "@canopy/contracts";
import { sameRoomQuote } from "./room-message";

type ExcerptEdit = { id: string; source?: ui.BotRoomEntry; text: string };

export function useRoomExcerpt(
  quote: ui.BotRoomEntry | undefined,
  current: ui.BotRoomEntry | undefined,
  epoch: number,
) {
  const [edit, setEdit] = useState<ExcerptEdit>();

  if (edit && edit.id !== quote?.id) setEdit(undefined);
  const previous = quote !== undefined && quote.epoch !== epoch;
  const matching = edit?.source && sameRoomQuote(edit.source, current);

  if (edit?.source && previous && !matching) setEdit({ id: edit.id, text: "" });
  const stale = quote !== undefined && (!current || (previous && !!edit && !matching));
  const excerpt = previous && !stale ? (matching ? edit.text : (current?.text ?? "")) : "";

  return {
    excerpt,
    issue: stale ? "This quote changed or is unavailable. Remove it or select it again in the group." : "",
    setExcerpt(text: string) {
      if (current) setEdit({ id: current.id, source: current, text });
    },
    restore(source: ui.BotRoomEntry, text: string) {
      setEdit({ id: source.id, source, text });
    },
    refresh: previous && current && stale ? () => setEdit(undefined) : undefined,
  };
}
