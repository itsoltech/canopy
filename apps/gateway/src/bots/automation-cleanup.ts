import { create } from "@bufbuild/protobuf";
import { AgentTool, RunAgentToolSchema } from "@canopy/contracts";
import { SqlClient } from "effect/sql";
import { runDatabase } from "../database-runner.ts";
import type { BotRuntimeOptions } from "./runtime-options.ts";

interface Session {
  id: string;
  kind: string;
  worker: string;
  revision: string;
  platform: string;
  device: string;
}

/** A tool approval may suspend a model turn. Only a terminal turn releases its card sessions. */
export async function releaseBotAutomation(options: BotRuntimeOptions, turnId: string) {
  const run = options.runAutomation;

  if (!run) return;

  const sessions = await runDatabase(
    options.runtime,
    SqlClient.SqlClient.use(
      (sql) => sql<Session>`
 SELECT a.id, a.rule_options->0->>'kind' AS kind,
    a.rule_options->0->>'targetId' AS worker, a.rule_options->0->>'automationRevision' AS revision,
    coalesce(c.arguments->>'platform','') AS platform,coalesce(c.arguments->>'device_id','') AS device
 FROM bot_approvals a JOIN bot_turns t ON t.id=a.turn_id AND t.bot_id=a.bot_id
 JOIN bots b ON b.id=t.bot_id JOIN bot_tool_calls c ON c.turn_id=t.id AND c.id=a.id
 WHERE a.turn_id=${turnId} AND a.status='approved' AND a.kind='approval' AND t.finished_at IS NOT NULL
 AND b.owner_user_id=${options.userId} AND c.tool->>'source'='platform'
 AND c.tool->>'name' IN ('use_browser','use_device') AND a.rule_options->0->>'kind' IN ('browser','device')`,
    ),
  );

  await Promise.allSettled(
    sessions.map((s) =>
      run(
        s.worker,
        create(RunAgentToolSchema, {
          tool: s.kind === "browser" ? AgentTool.BROWSER : AgentTool.DEVICE,
          session: s.kind + "-" + s.id,
          operation: "release",
          deviceId: s.device,
          platform: s.platform,
        }),
        AbortSignal.timeout(15000),
        s.revision,
      ),
    ),
  );
}
