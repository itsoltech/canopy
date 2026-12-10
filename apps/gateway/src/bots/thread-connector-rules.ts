import { runDatabase } from "../database-runner.ts";
import { rowLock } from "./storage.ts";
import { botThreadConnection } from "../store/module-access.ts";
import { create, toJson } from "@bufbuild/protobuf";
import { bots, ui, type ConnectorTool } from "@canopy/contracts";
import { Effect, type ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { GatewayStore } from "../store/store.ts";
import type { StoreDatabase } from "../store/transaction.ts";
import { BotStore } from "./store.ts";
import { projectInBotScope, readBotProjectIds } from "./project-scope.ts";

/** Only the gateway's validated connector path calls this. Worker permission payloads cannot claim a connector rule. */
export function allowThreadConnector(
  runtime: ManagedRuntime.ManagedRuntime<GatewayStore | BotStore | StoreDatabase, unknown>,
  user: string,
  interaction: ui.Interaction,
  tool: ConnectorTool,
) {
  return runDatabase(
    runtime,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      return yield* sql.withTransaction(
        Effect.gen(function* () {
          const started = yield* sql<{
            bot_id: string;
            project_id: string | null;
          }>`SELECT s.bot_id, t.project_id FROM bot_started_threads s
        JOIN bots b ON b.id = s.bot_id JOIN threads t ON t.id = s.thread_id
        WHERE ${botThreadConnection(sql, user)} AND s.thread_id = ${interaction.threadId}
          AND coalesce(b.configuration ->> 'threadPermission', 'user_default') IN ('', 'same_bot', 'user_default')
          AND b.owner_user_id = ${user} AND t.owner_user_id = b.owner_user_id
          AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL ${rowLock(sql, sql`FOR UPDATE OF b`)}`;

          const delegation = started[0];

          if (!delegation || interaction.status !== "pending") return interaction;
          const { bot_id: botId, project_id: projectId } = delegation;
          const scope = yield* readBotProjectIds(sql, user, botId);

          if (!projectInBotScope(scope, projectId ?? "")) return interaction;
          yield* sql`SELECT id FROM threads WHERE id=${interaction.threadId} ${rowLock(sql)}`;

          const { matched } = yield* BotStore.use((s) =>
            s.matchingRule(
              user,
              botId,
              {
                id: interaction.requestId,
                turn_id: interaction.turnId,
                call_key: interaction.requestId,
                arguments: {},
                status: "pending",
                result: null,
                tool: {
                  source: "mcp",
                  name: tool.name,
                  serverId: tool.accountId,
                  remoteName: tool.remoteName,
                  serverName: tool.accountName,
                  description: tool.description,
                  parameters: {},
                  readOnly: tool.readOnly,
                },
              },
              "",
            ),
          );

          if (!matched) return interaction;

          const answered = yield* GatewayStore.use((s) =>
            s.answerInteraction(
              interaction.requestId,
              { userId: user },
              create(ui.AnswerInteractionRequestSchema, { requestId: interaction.requestId, allow: true }),
            ),
          );

          if (answered.status === "allowed")
            yield* sql`UPDATE interaction_requests SET allowed_by_bot_rule = ${JSON.stringify(toJson(bots.BotApprovalRuleSchema, matched))} WHERE id = ${interaction.requestId}`;

          return answered;
        }),
      );
    }),
  );
}
