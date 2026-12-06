import type { ReactNode } from "react";
import { timestampDate, type Timestamp } from "@bufbuild/protobuf/wkt";
import { MessageSwipe } from "../../ui/MessageSwipe";
import { useClock } from "../settings/display";

export function ThreadMessageSwipe({
  at,
  onReply,
  children,
}: {
  at?: Timestamp | undefined;
  onReply?: (() => void) | undefined;
  children: ReactNode;
}) {
  const clock = useClock();

  return (
    <MessageSwipe time={at && clock.time(timestampDate(at))} onReply={onReply}>
      {children}
    </MessageSwipe>
  );
}
