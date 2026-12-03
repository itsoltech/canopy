import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import {
  threadActivityCandidates,
  threadActivityDetails,
  type ActivityScope,
} from "../store/plugin-thread-activity.ts";
import { botActivityCandidates, botActivityDetails } from "./plugin-activity.ts";

const ACTOR_LIMIT = 16;

function active(state: string) {
  return state === "working" || state === "approval" || state === "answer" ? 1 : 0;
}

/** Local plugin activity: the most active threads and bots in scope, with the requested detail fields. */
export function pluginActivitySnapshot(owner: string, scope: ActivityScope, fields: ReadonlySet<string>) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const limit = ACTOR_LIMIT + 1;

    const threads =
      scope.kind === "current" && "botId" in scope ? [] : yield* threadActivityCandidates(sql, owner, scope, limit);

    const bots =
      scope.kind === "current" && "threadId" in scope ? [] : yield* botActivityCandidates(sql, owner, scope, limit);

    const candidates = [
      ...threads.map((thread) => ({ actor: thread.actor, activityAt: thread.activityAt, thread })),
      ...bots.map((bot) => ({ ...bot, thread: undefined })),
    ].sort(
      (a, b) =>
        active(b.actor.state) - active(a.actor.state) ||
        b.activityAt.localeCompare(a.activityAt) ||
        a.actor.id.localeCompare(b.actor.id),
    );

    const actors = yield* Effect.forEach(candidates.slice(0, ACTOR_LIMIT), (row) =>
      row.thread
        ? threadActivityDetails(sql, owner, row.thread, fields)
        : botActivityDetails(sql, owner, row.actor, fields),
    );

    return create(ui.GetPluginActivityResponseSchema, { actors, truncated: candidates.length > ACTOR_LIMIT });
  });
}
