import { runDatabase } from "../database-runner.ts";
import { create, type JsonValue } from "@bufbuild/protobuf";
import {
  ConnectorToolSchema,
  connectors,
  ui,
  type AgentToolCall,
  type ConnectorTool,
  type ThreadEvent,
} from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { GatewayStore } from "../store/store.ts";
import { canonicalJson } from "../store/instance-config.ts";
import type { GitHubAccounts } from "../github/index.ts";
import type { ConnectorHost } from "./ports.ts";
import { mcpTools } from "../bots/mcp.ts";
import type { McpConnection, ToolSpec } from "../bots/types.ts";
import { connectorCatalog, connectorLabel, connectorType } from "./catalog.ts";
import { completeOAuth } from "./oauth-completion.ts";
import {
  ConnectorFailure,
  digest,
  type AccountRow,
  ConnectorStore,
  type Credentials,
  type ExecutionSource,
} from "./store.ts";
import { oauthIssueAccessChanged } from "./oauth-identity.ts";
import { OAuthNetworkFailure } from "./oauth-network.ts";
import { authorizeOAuth, redactConnector, revokeOAuth, sessionOAuthEgress } from "./oauth.ts";
import { beginConnectorOAuth } from "./oauth-begin.ts";
import { slackUserCredentials } from "./slack-user-refresh.ts";
import { handleConnectorCall } from "./calls.ts";
import { executeConnector } from "./execute.ts";
import { SLACK_POST_ACTION, slackPostName } from "./slack-post-tool.ts";
import { scopedConnectorCatalog, type ConnectorToolScope } from "./scoped-catalog.ts";
import { searchIssues } from "./issue-search.ts";
import { ThreadSuggestions } from "./thread-suggestions.ts";
import { githubRepositoryTools } from "./github-repository-tools.ts";
import { worktreeMerged } from "./merged-pr.ts";
import { connectorTestError, ConnectorTestFailure } from "./test-error.ts";

/** Catalog input schemas are stored as the JSON text of the object the MCP server sent. */
const inputSchema = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.JsonObject));

export class ConnectorsRuntime {
  readonly #active = new Map<string, { fingerprint: string; promise: Promise<JsonValue> }>();
  readonly threadSuggestions: ThreadSuggestions;
  readonly #host: ConnectorHost;
  #stopped = false;
  constructor(host: ConnectorHost) {
    this.#host = host;
    this.threadSuggestions = new ThreadSuggestions(this, (id) => this.#connection(host.userId, id), host.github);
  }
  run<A, E, R extends never>(use: (store: ConnectorStore["Service"]) => Effect.Effect<A, E, R>): Promise<A> {
    return runDatabase(this.#host.runtime, ConnectorStore.use(use));
  }
  stop() {
    this.#stopped = true;
    this.threadSuggestions.stop();
  }
  /** Gateway-owned cleanup read for a GitHub account granted to the worktree's project. */
  async worktreeMerged(
    userId: string,
    projectId: string,
    workerId: string,
    repository: string,
    branch: string,
    head: string,
    signal?: AbortSignal,
  ) {
    if (userId !== this.#host.userId || !projectId || !repository || !head) return false;

    return worktreeMerged(
      this,
      (user, id) => this.#connection(user, id),
      userId,
      projectId,
      workerId,
      repository,
      branch,
      head,
      signal,
    );
  }
  /** A read-only connection with a live account check and the connector audit for each provider call. */
  async connectReadAccount(user: string, id: string) {
    const connection = await this.#connection(user, id);

    return {
      ...connection,
      current: () => this.run((s) => s.owned(user, id)),
      audit: async (tool: string, outcome: string) => {
        await this.run((s) => s.audit({ userId: user, accountId: id }, tool, outcome));
      },
    };
  }

  searchIssues(request: ui.SearchIssuesRequest, signal: AbortSignal, github: GitHubAccounts) {
    return searchIssues(this, (id) => this.#connection(this.#host.userId, id), github, request, signal);
  }

  async list(request: connectors.ListConnectorsRequest) {
    if (request.threadId && request.botId) throw new ConnectorFailure("Choose a thread or bot");
    const user = this.#host.userId;

    const accounts = await this.run((s) =>
      Effect.gen(function* () {
        const rows = yield* s.list(
          user,
          {
            ...(request.threadId && { threadId: request.threadId }),
            ...(request.botId && { botId: request.botId }),
          },
          true,
        );

        return yield* s.views(rows);
      }),
    );

    const apps = await this.run((s) => s.appTypes(this.#host.userId));

    const types = connectorCatalog(apps);

    if (
      (request.threadId || request.botId) &&
      accounts.some((account) => account.connectorType === "github_repository")
    )
      types.push(create(connectors.ConnectorTypeSchema, { id: "github_repository", name: "GitHub" }));

    return create(connectors.ListConnectorsResponseSchema, { types, accounts });
  }
  save(
    request: connectors.SaveConnectorAccountRequest,
    receipt?: (sql: SqlClient.SqlClient, account: connectors.ConnectorAccount) => Effect.Effect<void>,
  ) {
    return this.run((s) => s.save(this.#host.userId, request, receipt));
  }
  access(request: connectors.SetConnectorAccessRequest) {
    return this.run((s) => s.access(this.#host.userId, request));
  }
  saveApp(request: connectors.SaveConnectorOAuthAppRequest) {
    return this.run((s) => s.saveApp(this.#host.userId, request));
  }
  begin(request: connectors.BeginConnectorOAuthRequest, manualReturn = false) {
    return beginConnectorOAuth(this, this.#host.userId, request, this.#host, manualReturn);
  }
  async complete(input: connectors.CompleteConnectorOAuthRequest) {
    return completeOAuth(this, this.#host.userId, input, this.#host.messengerTransport);
  }
  /** Lock covers rotated refresh tokens across processes; no vendor request starts with stale credentials. */
  async #connection(
    user: string,
    id: string,
    testing = false,
    known?: AccountRow,
  ): Promise<{ row: AccountRow; value: Credentials; server: McpConnection }> {
    const account = known ?? (await this.run((s) => s.owned(user, id)));

    if (account.connector_type === "github_repository")
      throw new ConnectorFailure("GitHub repository tools run in the gateway");

    const result =
      account.connector_type === "slack" && account.auth_kind === "oauth"
        ? await slackUserCredentials(this.#host.runtime, user, id, testing)
        : await this.run((s) =>
            s.transaction(
              Effect.gen(function* () {
                const row = yield* s.owned(user, id, true);

                // Authentication may change after the initial read; Slack refresh must always commit its claim first.
                if (row.connector_type === "slack" && row.auth_kind === "oauth")
                  return yield* Effect.fail(new ConnectorFailure("Connector changed; try again"));

                if (row.status !== "connected" && !(testing && row.status === "error"))
                  return yield* Effect.fail(new ConnectorFailure("Connector needs reconnect or is disconnected"));
                const value = yield* s.credentials(row);

                if (
                  row.auth_kind === "oauth" &&
                  (!value.tokens || (value.expiresAt !== undefined && value.expiresAt <= Date.now() + 30_000))
                ) {
                  const app = yield* s.app(user, row.connector_type);
                  const previous = { ...value };

                  const refreshed = yield* Effect.tryPromise({
                    try: async () => {
                      if (!value.tokens?.refresh_token) return false;
                      const egress = sessionOAuthEgress(row, value, app);
                      const redirect = await authorizeOAuth(row, egress, value, "");

                      return !redirect && !!value.tokens;
                    },
                    catch: (cause) => (cause instanceof OAuthNetworkFailure ? cause : false),
                  }).pipe(Effect.catch(Effect.succeed));

                  if (refreshed !== true) {
                    yield* s.status(row, "needs_reconnect");

                    return refreshed || undefined;
                  }

                  const issueAccessChanged =
                    connectorType(row.connector_type)?.capabilities.includes("issues.list") &&
                    oauthIssueAccessChanged(previous, value);

                  yield* s.updateCredentials(row, value, row.status, issueAccessChanged);
                }

                return { row, value };
              }),
            ),
          );

    if (result instanceof OAuthNetworkFailure) throw result;

    if (!result) throw new ConnectorFailure("Connector needs reconnect");
    const { row, value } = result;

    const headers = {
      ...value.headers,
      ...(value.tokens && { Authorization: `Bearer ${value.tokens.access_token}` }),
    };

    return {
      row,
      value,
      server: {
        id: row.id,
        name: `${connectorLabel(row.connector_type)} · ${row.name}`,
        url: row.url,
        transport: row.transport,
        enabled: true,
        headers,
        namespace: row.namespace,
      },
    };
  }

  async test(
    id: string,
    user = this.#host.userId,
  ): Promise<{ tools: ConnectorTool[]; account: connectors.ConnectorAccount }> {
    const account = await this.run((s) => s.owned(user, id));

    if (account.connector_type === "github_repository") {
      await this.#host.github.agentBinding(account.id, BigInt(account.revision));

      return { tools: githubRepositoryTools(account), account: await this.run((s) => s.view(account)) };
    }

    const connection = await this.#connection(user, id, true, account);

    try {
      const catalog = await mcpTools(connection.server, AbortSignal.timeout(20_000));

      const tools = catalog
        .filter(
          (tool) =>
            tool.remoteName !== SLACK_POST_ACTION &&
            (connection.row.connector_type !== "slack" || tool.name !== slackPostName(connection.row)) &&
            redactConnector(tool.remoteName ?? tool.name, connection.value) === (tool.remoteName ?? tool.name) &&
            redactConnector(tool.name, connection.value) === tool.name,
        )
        .map((tool) =>
          create(ConnectorToolSchema, {
            accountId: id,
            connectorType: connection.row.connector_type,
            accountName: connection.row.name,
            name: tool.name,
            remoteName: tool.remoteName ?? tool.name,
            description: redactConnector(tool.description, connection.value),
            inputSchemaJson: redactConnector(JSON.stringify(tool.parameters), connection.value),
            readOnly: tool.readOnly === true,
          }),
        );

      await this.run((s) => s.saveTools(connection.row, tools));

      return { tools, account: await this.run((s) => s.owned(user, id).pipe(Effect.flatMap(s.view))) };
    } catch (cause) {
      const error = connectorTestError(cause, connection.row.connector_type, connection.value);
      console.warn(`Connector test failed (${connection.row.id}): ${error.detail}`);
      await this.run((s) => s.status(connection.row, "error", error));
      const account = await this.run((s) => s.owned(user, id).pipe(Effect.flatMap(s.view)));
      throw new ConnectorTestFailure(account, error.message);
    }
  }
  async tools(
    user: string,
    scope: ConnectorToolScope,
    includeSlackPost = true,
    includeSlackFiles = true,
  ): Promise<ConnectorTool[]> {
    return (await scopedConnectorCatalog(this, this.#host.runtime, user, scope, includeSlackPost, includeSlackFiles))
      .tools;
  }
  async botTools(botId: string, allowSlackPost = false, filesEnabled = true): Promise<ToolSpec[]> {
    const { tools, accountRevisions, repositoryRevisions } = await scopedConnectorCatalog(
      this,
      this.#host.runtime,
      this.#host.userId,
      { botId },
      allowSlackPost,
      filesEnabled,
    );

    return tools.map((t) => ({
      name: t.name,
      description: t.description,
      parameters: inputSchema(t.inputSchemaJson),
      source: "mcp",
      serverId: t.accountId,
      connectorAccessRevision: accountRevisions.get(t.accountId)!,
      serverName: `${connectorLabel(t.connectorType)} · ${t.accountName}`,
      remoteName: t.remoteName,
      ...(repositoryRevisions.has(t.accountId) && { repositoryAccessRevision: repositoryRevisions.get(t.accountId)! }),
      readOnly: t.readOnly,
    }));
  }
  /** Canonical timeline labels come from owned accounts, never from worker-supplied metadata. */
  async enrich(events: ThreadEvent[]) {
    const catalogs = new Map<string, readonly AccountRow[]>();

    for (const event of events) {
      const body = event.body;
      const item = body.case === "itemStarted" || body.case === "itemCompleted" ? body.value.item : undefined;

      if (item?.content.case !== "toolCall") continue;
      const call = item.content.value;
      let catalog = catalogs.get(event.threadId);

      if (!catalog) {
        const thread = await runDatabase(
          this.#host.runtime,
          GatewayStore.use((s) => s.thread(event.threadId, true, true)),
        );

        // Deleted journals are resolved by ingest; missing labels must not prevent their ACK policy.
        if (thread.deleted_at) continue;
        catalog = await this.run((s) => s.list(thread.owner_user_id)).catch(() => []);
        catalogs.set(event.threadId, catalog);
      }

      // Preserve attribution after a grant was removed or the account disconnected.
      const found = catalog.find((row) => call.name.startsWith(`${row.namespace.slice(0, 39)}__`));
      call.connectorAccountId = found?.id ?? "";
      call.connectorType = found?.connector_type ?? "";
      call.connectorAccountName = found?.name ?? "";

      if (found) call.server = connectorLabel(found.connector_type);
    }
  }
  async disconnect(id: string) {
    const { value, account, row } = await this.run((s) => s.disconnect(this.#host.userId, id));
    const app = await this.run((s) => s.app(this.#host.userId, row.connector_type));

    const revoked = await revokeOAuth(value, sessionOAuthEgress(row, value, app));

    await this.run((s) =>
      s.audit({ userId: this.#host.userId, accountId: id }, "revoke", revoked ? "revoked" : "local_only"),
    );

    return account;
  }
  /** "changed" when `expectedRevision` no longer matches (the account stays). */
  async remove(
    id: string,
    options?: {
      readonly expectedRevision?: bigint;
      readonly receipt?: (sql: SqlClient.SqlClient) => Effect.Effect<void>;
      readonly changedReceipt?: (sql: SqlClient.SqlClient) => Effect.Effect<void>;
    },
  ) {
    return this.run((s) => s.remove(this.#host.userId, id, options));
  }
  async call(
    source: ExecutionSource,
    callId: string,
    toolName: string,
    args: JsonObject,
    signal: AbortSignal,
    replayOnly = false,
    checkBotAccess?: () => Promise<void>,
  ): Promise<JsonValue> {
    // Authorization precedes even replay lookup, so a revoked account cannot disclose old results.
    await checkBotAccess?.();
    const account = await this.run((s) => s.authorize(source));
    const { botLease: _botLease, ...identity } = source;
    const legacyFingerprint = digest(JSON.stringify([identity, toolName, args]));

    const scope =
      account.connector_type === "github_repository"
        ? await this.#host.github.agentBinding(account.id, BigInt(account.revision))
        : undefined;

    if (scope && source.botId && source.repositoryAccessRevision !== `${account.revision}/${scope.accountRevision}`)
      throw new ConnectorFailure("Repository access changed after this bot received its tools");

    const fingerprint = digest(
      canonicalJson(
        scope
          ? [identity, toolName, args, String(account.revision), String(scope.accountRevision)]
          : [identity, toolName, args],
      ),
    );

    const active = this.#active.get(callId);

    if (active) {
      if (active.fingerprint !== fingerprint) throw new ConnectorFailure("Connector call identity mismatch");

      return active.promise;
    }

    const promise = executeConnector(
      {
        host: this.#host,
        githubScope: scope,
        replayOnly,
        ...(checkBotAccess && { checkBotAccess }),
        run: (use) => this.run(use),
        stopped: () => this.#stopped,
        catalog: async (user, id) => (await this.test(id, user)).tools,
        connection: (user, id) => this.#connection(user, id),
      },
      source,
      account,
      callId,
      toolName,
      args,
      fingerprint,
      legacyFingerprint,
      signal,
    );

    this.#active.set(callId, { fingerprint, promise });

    try {
      return await promise;
    } finally {
      this.#active.delete(callId);
    }
  }
  handle(request: AgentToolCall, workerId: string) {
    return handleConnectorCall(
      {
        host: this.#host,
        run: (use) => this.run(use),
        call: (...input) => this.call(...input),
      },
      request,
      workerId,
    );
  }
}
