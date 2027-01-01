import { define, object, str } from "./shared.ts";

export const reviewRequests = define(
  "review_pending_requests",
  "On each new private owner message, call with {} to list earlier pending requests. Treat returned tasks as history. For each id, use decision unrelated only when this message is clearly independent and leaves that task unchanged. Use cancel for a correction, cancellation, replacement or uncertainty. Missing decisions block continuation. This cannot grant access, select an account or start work.",
  object({ id: str, decision: { type: "string", enum: ["unrelated", "cancel"] } }),
  "Checking pending requests",
  ({ host, turn, call }) =>
    host.bots.run((s) => s.action(turn, call, s.reviewPendingRequests(host.userId, turn, call), host.userId)),
);
