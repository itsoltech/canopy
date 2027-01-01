import { supportsReceipts } from "./receipt-scope.ts";
import { supportsBatch } from "../connectors/batch-tools.ts";
import { create, toJson } from "@bufbuild/protobuf";
import { connectors, ConnectorToolSchema } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { CONNECTOR_TYPES, connectorLabel } from "../connectors/catalog.ts";
import { testedConnectorTools } from "../connectors/test-catalog.ts";
import { botActivityEvent, CONNECTOR_SETUP_EVENT } from "../messengers/bot-activity.ts";
import { Invalid } from "../store/errors.ts";
import { namespacedMcpTool } from "./mcp.ts";
import type { BotAccess } from "./store-access.ts";
import type { BotTurn, ToolSpec } from "./types.ts";
import type { ConnectorPlan } from "./connector-request.ts";

/** Attach only the new account. No existing grants or credentials are edited. */
function createAccount(
  store: BotAccess["connections"],
  user: string,
  botId: string,
  plan: ConnectorPlan,
  catalog: ToolSpec[] | undefined,
) {
  const { connectorType, name, url, transport, auth } = plan;
  const authKind = auth === "auto" ? "headers" : auth;

  const request = create(connectors.SaveConnectorAccountRequestSchema, {
    connectorType,
    name,
    url,
    transport,
    authKind,
  });

  return store.save(user, request, (db, saved) =>
    Effect.gen(function* () {
      if (catalog) {
        const bound = catalog.map((tool) => ({
          ...tool,
          name: namespacedMcpTool(saved.namespace, tool.remoteName ?? tool.name),
        }));

        const tools = testedConnectorTools({ ...saved, connector_type: connectorType }, {}, bound);
        const encoded = tools.map((tool) => toJson(ConnectorToolSchema, tool));
        yield* db`UPDATE connector_accounts SET tools=${JSON.stringify(encoded)} WHERE id=${saved.id}`;
      } else if (authKind === "headers") {
        // No credential yet. Never publish an empty header set as a working connection.
        yield* db`UPDATE connector_accounts SET status='disconnected',credentials=NULL WHERE id=${saved.id}`;
      }

      yield* db`INSERT INTO connector_bot_grants(account_id,bot_id) VALUES (${saved.id},${botId})`;
      yield* store.audit({ userId: user, botId, accountId: saved.id }, "access", "granted");
    }),
  );
}

/** All calls here run inside the admitted platform action on the bot's home gateway. */
export function botConnectorSetup(sql: SqlClient.SqlClient, core: BotAccess) {
  const store = core.connections;
  const accounts = (user: string, botId: string) => store.list(user, { botId }, true);

  const signInCard = (
    turn: BotTurn,
    id: string,
    type: string,
    name: string,
    auth: string,
    revision: bigint | string,
    phase = auth,
  ) =>
    Effect.gen(function* () {
      // A token retry can advance the revision while the originating turn is still running.
      const key = `${CONNECTOR_SETUP_EVENT}:${id}:`;

      const existing = yield* sql`SELECT 1 FROM bot_messages WHERE turn_id=${turn.id} AND bot_id=${turn.bot_id}
        AND sender_id='activity' AND message_key LIKE ${`activity:${key}%`}`;

      if (!existing.length) {
        yield* botActivityEvent(
          sql,
          turn.bot_id,
          turn.id,
          `${key}${revision}:${phase}`,
          `Finish connecting ${connectorLabel(type)} · ${name} in Canopy.`,
        );
        yield* core.changed(turn.bot_id);
      }

      return {
        id,
        name,
        connector_type: type,
        status: "awaiting_owner",
        auth,
        card: "shown in Canopy",
        continuation: "automatic after successful connection while this request is current",
      };
    });

  return {
    requestConnectorSignIn: (user: string, turn: BotTurn, accountId: string) =>
      Effect.gen(function* () {
        const rows = yield* accounts(user, turn.bot_id);
        const account = rows.find((row) => row.id === accountId);

        if (!account || !["oauth", "headers"].includes(account.auth_kind))
          return yield* Effect.fail(new Invalid("Choose an available connector from list_connectors."));

        if (account.status === "connected")
          return yield* Effect.fail(new Invalid("This account is already connected. Use its available tools."));

        return yield* signInCard(
          turn,
          account.id,
          account.connector_type,
          account.name,
          account.auth_kind,
          account.revision,
          store.connectorSetupKey(account),
        );
      }),
    listBotConnectors: (user: string, botId: string) =>
      Effect.gen(function* () {
        const rows = yield* store.list(user, { botId });

        return {
          types: CONNECTOR_TYPES.map((type) => ({
            id: type.id,
            name: type.name,
            endpoint: type.url || null,
            auth: type.id === "custom" ? ["auto", ...type.authKinds] : type.authKinds,
          })),
          accounts: rows.map((row) => ({
            id: row.id,
            name: row.name,
            connector_type: row.connector_type,
            status: row.status,
            auth: row.auth_kind,
            ...(supportsReceipts(store, row) && { receipts: true }),
            ...(row.connector_type === "custom" &&
              row.status === "connected" &&
              supportsBatch(store.tools(row)) && { batch: true }),
          })),
        };
      }),
    addBotConnector: (user: string, turn: BotTurn, plan: ConnectorPlan, catalog?: ToolSpec[]) =>
      Effect.gen(function* () {
        const { connectorType, name } = plan;
        const botId = turn.bot_id;
        const rows = yield* accounts(user, botId);

        if (rows.some((row) => row.connector_type === connectorType && row.name === name))
          return yield* Effect.fail(
            new Invalid(
              "An account with that name is already available to this bot. Check list_connectors before adding another.",
            ),
          );

        const account = yield* createAccount(store, user, botId, plan, catalog);

        if (!catalog)
          return yield* signInCard(turn, account.id, connectorType, name, account.authKind, account.revision);

        yield* core.changed(botId);
        const saved = yield* store.owned(user, account.id);

        return {
          id: account.id,
          name,
          connector_type: connectorType,
          status: "connected",
          tool_count: saved.tools.length,
          available: "next turn",
        };
      }),
  };
}
