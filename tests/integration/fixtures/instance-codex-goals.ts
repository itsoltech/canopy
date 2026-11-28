import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { JsonObject } from "@canopy/domain";
import { Schema } from "effect";
import { recordProbe } from "./instance-probe.ts";

const Goal = Schema.Struct({
  threadId: Schema.String,
  objective: Schema.String,
  status: Schema.String,
  tokenBudget: Schema.NullOr(Schema.Number),
  tokensUsed: Schema.Number,
  timeUsedSeconds: Schema.Number,
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
});

const Params = Schema.Struct({
  threadId: Schema.String,
  objective: Schema.optionalKey(Schema.String),
  status: Schema.optionalKey(Schema.String),
  tokenBudget: Schema.optionalKey(Schema.NullOr(Schema.Number)),
});

/** A native goal lives in the selected CODEX_HOME and keeps cumulative counters until clear. */
export function instanceCodexGoals(
  home: string,
  send: (message: JsonObject) => void,
  notify: (method: string, params: JsonObject) => void,
) {
  const dir = join(home, "goals");
  const path = (threadId: string) => join(dir, threadId);

  const read = (threadId: string) =>
    existsSync(path(threadId))
      ? Schema.decodeSync(Schema.fromJsonString(Goal))(readFileSync(path(threadId), "utf8"))
      : null;

  const report = (goal: typeof Goal.Type, turnId: string | null) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path(goal.threadId), JSON.stringify(goal));
    notify("thread/goal/updated", { threadId: goal.threadId, turnId, goal });
  };

  return {
    handle(id: number, method: string, params: JsonObject) {
      if (!method.startsWith("thread/goal/")) return false;
      const fields = Schema.decodeUnknownSync(Params)(params);
      const { threadId } = fields;
      const goal = read(threadId);

      if (method === "thread/goal/get") send({ id, result: { goal } });
      else if (method === "thread/goal/clear") {
        rmSync(path(threadId), { force: true });
        notify("thread/goal/cleared", { threadId });
        send({ id, result: {} });
      } else if (method === "thread/goal/set") {
        const next = {
          objective: "",
          status: "active",
          tokenBudget: null,
          tokensUsed: 0,
          timeUsedSeconds: 0,
          createdAt: 1,
          ...goal,
          ...fields,
          updatedAt: 2,
        };

        recordProbe("codex", `goal/${next.status}`, threadId);
        report(next, null);
        send({ id, result: { goal: next } });
      } else throw new Error(`Unexpected native goal RPC ${method}`);

      return true;
    },
    charge(threadId: string, turnId: string, text: string) {
      const match = /^METER_GOAL:(\d+)$/.exec(text);

      if (!match) return;
      const goal = read(threadId);

      if (goal?.status !== "active") return;
      const tokensUsed = goal.tokensUsed + Number(match[1]);
      report(
        {
          ...goal,
          tokensUsed,
          timeUsedSeconds: goal.timeUsedSeconds + 1,
          status: goal.tokenBudget !== null && tokensUsed >= goal.tokenBudget ? "budgetLimited" : "active",
        },
        turnId,
      );
    },
  };
}
