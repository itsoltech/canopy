import type { ComponentProps } from "react";
import { ThreadTimeline } from "../threads/ThreadTimeline";
import { ThreadFinishFindings } from "./ThreadFinishFindings";

export function ThreadFinishTimeline(props: ComponentProps<typeof ThreadTimeline>) {
  const { thread, home, stream } = props.state;

  return (
    <ThreadFinishFindings thread={thread} live={!home.away && stream.connection === "live"}>
      <ThreadTimeline {...props} />
    </ThreadFinishFindings>
  );
}
