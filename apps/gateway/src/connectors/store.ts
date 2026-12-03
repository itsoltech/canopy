import { SqlClient } from "effect/sql";
import { issueSources, type IssueScope } from "./issue-access.ts";
import { connectorAccounts } from "./accounts.ts";
import { connectorSealing } from "./sealing.ts";
import { connectorWrites } from "./store-writes.ts";
import { connectorState } from "./store-state.ts";
import { Context, Effect, Layer } from "effect";
import { connectorTransaction } from "../config-sync/connector-records.ts";
import { connectorSlackMessaging } from "./store-slack-messaging.ts";
import { connectorApps } from "./store-apps.ts";
import { threadConnectorGrant, threadConnectorList } from "./thread-grant.ts";
import {
  activeSuggestionIssues,
  linearSuggestionAccount,
  suggestionPlacement,
  suggestionSettingsRow,
} from "./thread-suggestion-access.ts";
import { queryMethods } from "../diagnostics/query-context.ts";

export { ConnectorFailure, digest, type AccountRow, type Credentials, type ExecutionSource } from "./records.ts";

/** Connector accounts in the gateway database, shared with the legacy bot RPC adapter; one persistence model. */
export function connectorStore(sql: SqlClient.SqlClient, key: Buffer) {
  const sealing = connectorSealing(sql, key);
  const base = { ...sealing, ...connectorAccounts(sql, sealing) };

  return {
    owned: base.owned,
    credentials: base.credentials,
    unseal: base.unseal,
    seal: base.seal,
    view: base.view,
    views: base.views,
    authorize: base.authorize,
    list: base.list,
    issueSources: (owner: string, scope?: IssueScope) => issueSources(sql, owner, scope),
    suggestionPlacement: (owner: string, workspace: string) => suggestionPlacement(sql, owner, workspace),
    suggestionSettingsRow: (owner: string, project: string) => suggestionSettingsRow(sql, owner, project),
    linearSuggestionAccount: (owner: string, project: string, account: string) =>
      linearSuggestionAccount(sql, owner, project, account),
    activeSuggestionIssues: (owner: string, project: string, urls: readonly string[]) =>
      activeSuggestionIssues(sql, owner, project, urls),
    updateCredentials: base.updateCredentials,
    audit: base.audit,
    transaction: <A, E, R>(effect: Effect.Effect<A, E, R>) => connectorTransaction(sql, key, effect),
    ...connectorWrites(sql, base, key),
    threadGrant: threadConnectorGrant(sql, base, key),
    threadPanel: (user: string, worker: string, project: string, threadId: string) =>
      threadConnectorList(sql, user, worker, project, threadId),
    ...connectorApps(sql, base, key),
    ...connectorSlackMessaging(sql, base, key),
    ...connectorState(sql, base, key),
  };
}

export class ConnectorStore extends Context.Service<ConnectorStore, ReturnType<typeof connectorStore>>()(
  "canopy/gateway/ConnectorStore",
) {
  static readonly layer = (key: Buffer) =>
    Layer.effect(
      ConnectorStore,
      Effect.map(SqlClient.SqlClient, (sql) => queryMethods("connectors.store", connectorStore(sql, key))),
    );
}
