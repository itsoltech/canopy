import type { ThreadState } from "./ThreadScreen";

export function canQuoteThread({ requests, blocked, thread, draftLocked }: ThreadState) {
  return requests.quoting ? requests.quotePending : !blocked && thread?.import?.mode !== "history" && !draftLocked;
}
