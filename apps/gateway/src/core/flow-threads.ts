import { emptyEvent, type FlowEvent, type ThreadTrigger } from "@canopy/domain/automations";
import { Option, Schema } from "effect";
import { readThreadEvents, type FlowThread } from "../store/flow-threads.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

const readCursor = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ binding: Schema.String, at: Schema.String, id: Schema.String })),
);

export function threadEvent(event: ThreadTrigger["event"], { threadId, title, state, branch }: FlowThread): FlowEvent {
  return {
    ...emptyEvent(event),
    provider: "canopy",
    key: threadId,
    threadId,
    title,
    branch,
    state,
    status: event === "approvalRequested" ? "pending" : event,
  };
}

export async function pollThreads(
  core: GatewayCore,
  trigger: ThreadTrigger,
  cursor: string,
  since: string,
  signal: AbortSignal,
): Promise<{ events: FlowEvent[]; cursor: string; status: string }> {
  signal.throwIfAborted();
  const { actions, options } = core[coreState];
  const binding = JSON.stringify([options.userId, trigger.projectId, trigger.event, since]);
  const after = cursor ? Option.getOrUndefined(readCursor(cursor)) : undefined;

  if (!trigger.projectId || !Number.isFinite(Date.parse(since)) || (cursor && after?.binding !== binding))
    return {
      events: [],
      cursor,
      status: "Canopy couldn’t resume thread checks. Turn this automation off and on again.",
    };

  const { page, more, next } = await actions.run(readThreadEvents(options.userId, trigger, since, after), { signal });
  signal.throwIfAborted();

  return {
    events: page.map((row) => threadEvent(trigger.event, row)),
    cursor: JSON.stringify({ binding, ...next }),
    status: more ? "Canopy checks the remaining thread events on the next run." : "Watching for thread changes",
  };
}
