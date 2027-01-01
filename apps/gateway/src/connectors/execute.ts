import { SLACK_POST_ACTION, SLACK_EDIT_ACTION, slackEditName, slackWrite } from "./slack-post-action.ts";
import { prepareSlackEdit } from "./slack-edit-dispatch.ts";
import { slackEditTool, connectorEdit } from "./slack-edit-tool.ts";
import type { PreparedPostEdit } from "../messengers/store-posts.ts";
import { Invalid } from "../store/errors.ts";
import { ordinaryTools, reservedRemote } from "./batch-tools.ts";
import type { JsonValue } from "@bufbuild/protobuf";
import type { ConnectorTool } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { runDatabase } from "../database-runner.ts";
import { requireOwnerBotTurn } from "../messengers/owner-turn.ts";
import { mcpCall } from "../bots/mcp.ts";
import type { McpConnection } from "../bots/types.ts";
import { connectorPermission, failed, type PermissionContext } from "./calls.ts";
import { redactConnector } from "./oauth.ts";
import { prepareSlackPost, slackPostChannel, slackPostName, slackPostTool } from "./slack-post-tool.ts";
import { ConnectorFailure, type AccountRow, type Credentials, type ExecutionSource } from "./store.ts";
import { prepareGitHubCall, type GitHubToolScope } from "./github-repository-call.ts";
import { githubRepositoryTools } from "./github-repository-tools.ts";
import { checkConnectorTurn } from "./turn-permissions.ts";
import { downloadConnectorSlackFile, slackDownloadScope } from "./slack-download.ts";
import {
  SLACK_DOWNLOAD_ACTION,
  SLACK_DOWNLOAD_SUFFIX,
  slackDownloadFileId,
  slackDownloadName,
  slackDownloadTool,
  supportsSlackDownload,
} from "./slack-download-tool.ts";

interface ExecutionContext extends PermissionContext {
  githubScope: GitHubToolScope | undefined;
  replayOnly: boolean;
  checkBotAccess?: () => Promise<void>;
  catalog(user: string, account: string): Promise<ConnectorTool[]>;
  connection(user: string, account: string): Promise<{ row: AccountRow; value: Credentials; server: McpConnection }>;
}

function failure(text: string): JsonValue {
  return { isError: true, content: [{ type: "text", text }] };
}

export async function executeConnector(
  context: ExecutionContext,
  source: ExecutionSource,
  account: AccountRow,
  callId: string,
  toolName: string,
  args: JsonObject,
  fingerprint: string,
  legacyFingerprint: string,
  signal: AbortSignal,
): Promise<JsonValue> {
  const { host, run } = context;
  const nativeDownload = supportsSlackDownload(account) && toolName === slackDownloadName(account);

  if (!nativeDownload && toolName.endsWith(SLACK_DOWNLOAD_SUFFIX))
    throw new ConnectorFailure("Connector tool is unavailable");
  const fileId = nativeDownload ? slackDownloadFileId(args) : undefined;

  if (nativeDownload && !fileId) return failure("Use a Slack file ID that starts with F.");
  const old = await run((s) => s.execution(callId));

  if (old) {
    if (reservedRemote(old.tool)) throw new ConnectorFailure("Connector tool is unavailable");

    if (old.fingerprint !== fingerprint && old.fingerprint !== legacyFingerprint)
      throw new ConnectorFailure("Connector call identity mismatch");

    if (context.githubScope) {
      const tool = githubRepositoryTools(account).find((entry) => entry.name === toolName);

      if (!tool) throw new ConnectorFailure("GitHub tool access changed");

      const prepared = await prepareGitHubCall(
        context.host.github,
        context.githubScope,
        account,
        tool,
        args,
        signal,
        () => authorizeGitHubSource(context, source),
      );

      await prepared.checkAccess();

      // A private file or issue may no longer be readable upstream even when repository metadata is visible.
      if (tool.readOnly && old.result && !failed(old.result)) {
        const verified = await prepared.send();

        if (failed(verified)) return verified;
      }
    }

    if (fileId) {
      if (source.threadId) await checkConnectorTurn(host, source, true);
      await slackDownloadScope(host.runtime, source, account, fileId);
    }

    await context.checkBotAccess?.();

    return old.result ?? failure("Outcome unknown after disconnect. Do not repeat a write without user confirmation.");
  }

  if (context.replayOnly) throw new ConnectorFailure("The connector execution receipt is unavailable");

  const tool = await resolveTool(context, source, account, toolName, nativeDownload);

  if (
    tool.remoteName === SLACK_POST_ACTION &&
    (!slackPostChannel(args) || (args["attachment_ids"] !== undefined && !source.botId))
  )
    return failure(
      "Choose a Slack conversation and provide a message of up to 4,000 characters or bot attachment IDs. Use the parent timestamp for a thread reply.",
    );

  if (source.botId && source.readOnlyOnly && !tool.readOnly)
    throw new ConnectorFailure("The connector tool now requires approval. Ask the user before retrying.");

  let edit: PreparedPostEdit | undefined;

  if (tool.remoteName === SLACK_EDIT_ACTION) {
    try {
      edit = await runDatabase(host.runtime, connectorEdit(source, args));
    } catch (error) {
      if (error instanceof Invalid) return failure(error.message);
      throw error;
    }
  }

  const binding = source.threadId
    ? await connectorPermission(
        context,
        source,
        callId,
        tool,
        args,
        signal,
        account.connector_type === "github_repository" ? fingerprint : undefined,
        edit?.message.text,
      )
    : undefined;

  const dispatch = async () => {
    if (source.threadId) await checkConnectorTurn(host, source, tool.readOnly, !!binding);

    const current = await run((s) =>
      s.authorize(source).pipe(
        Effect.flatMap((row) => {
          if (
            row.connector_type === "custom" &&
            !ordinaryTools(s.tools(row)).some(
              (t) => t.name === tool.name && t.remoteName === tool.remoteName && t.readOnly === tool.readOnly,
            )
          )
            return Effect.fail(new ConnectorFailure("Connector tool is unavailable"));

          return Effect.succeed(row);
        }),
      ),
    );

    if (account.connector_type === "custom" && BigInt(current.revision) !== BigInt(account.revision))
      throw new ConnectorFailure("Connector changed before dispatch");

    if (context.githubScope && BigInt(current.revision) !== BigInt(account.revision))
      throw new ConnectorFailure("GitHub repository access changed before dispatch");
    const prepared = await prepareCall(context, source, current, tool, args, callId, signal, fileId, edit, !!binding);
    const claimed = await run((s) => s.claimExecution(callId, source, tool.remoteName, fingerprint, binding));

    if (!claimed) throw new ConnectorFailure("Connector call already started; outcome unknown. Do not repeat writes.");

    if (prepared.checkAccess) await prepared.checkAccess();

    if (source.threadId) await checkConnectorTurn(host, source, tool.readOnly, !!binding);
    await context.checkBotAccess?.();
    signal.throwIfAborted();

    return { completion: prepared.send() };
  };

  const started = source.threadId ? await host.withTurnPermissionMutation(source.threadId, dispatch) : await dispatch();

  let result: JsonValue;

  try {
    result = await started.completion;
  } catch {
    result = failure(
      "Connector call interrupted or failed; outcome may be unknown. Do not automatically retry writes.",
    );
  }

  await run((s) => s.finishExecution(callId, source, tool.remoteName, result, failed(result)));

  return result;
}

async function prepareCall(
  context: ExecutionContext,
  source: ExecutionSource,
  current: AccountRow,
  tool: ConnectorTool,
  args: JsonObject,
  callId: string,
  signal: AbortSignal,
  fileId: string | undefined,
  edit: PreparedPostEdit | undefined,
  approved: boolean,
): Promise<{ send(): Promise<JsonValue>; checkAccess?(): Promise<void> }> {
  if (context.githubScope)
    return prepareGitHubCall(context.host.github, context.githubScope, current, tool, args, signal, () =>
      authorizeGitHubSource(context, source),
    );

  if (slackWrite(tool.remoteName)) {
    const sender = await context.run((s) => s.slackMessagingSender(current));

    if (!sender)
      return { send: async () => failure("Slack messaging is disconnected. Open Connectors in Canopy to connect it.") };

    const checkAccess = async () => {
      const authorized = await context.run((s) => s.authorize(source));
      const active = await context.run((s) => s.slackMessagingSender(authorized));

      if (source.botId && !context.checkBotAccess) {
        if (!source.turnId || !source.botLease) throw new ConnectorFailure("Posting requires an active bot turn.");
        const turn = { id: source.turnId, bot_id: source.botId, lease_token: source.botLease };
        await runDatabase(
          context.host.runtime,
          SqlClient.SqlClient.use((sql) => requireOwnerBotTurn(sql, source.userId, turn)),
        );
      }

      if (active?.id !== sender.id || BigInt(active.revision) !== BigInt(sender.revision))
        throw new ConnectorFailure("Slack messaging changed. Check the connected account and send again.");
    };

    if (edit) {
      if (edit.accountId !== sender.id) throw new ConnectorFailure("Slack messaging changed.");

      const send = await prepareSlackEdit(
        context.host,
        source,
        String(sender.revision),
        edit,
        callId,
        signal,
        async () => {
          if (source.threadId) await checkConnectorTurn(context.host, source, false, approved);
          await context.checkBotAccess?.();
        },
      );

      return { send };
    }

    const send = await prepareSlackPost(
      context.host.runtime,
      source,
      sender.id,
      args,
      callId,
      () => context.host.attachmentLimits(),
      signal,
      context.host.messengerTransport,
    );

    return { send, checkAccess };
  }

  const connection = await context.connection(source.userId, source.accountId);

  if (BigInt(current.revision) !== BigInt(connection.row.revision))
    throw new ConnectorFailure("Connector changed; try again");

  if (fileId) {
    const token = connection.value.tokens?.access_token;

    if (!token) return { send: async () => failure("Reconnect the Slack account to download this file.") };

    return {
      send: async () =>
        downloadConnectorSlackFile({
          runtime: context.host.runtime,
          source,
          account: current,
          fileId,
          limits: await context.host.attachmentLimits(),
          token,
          signal,
          transport: context.host.messengerTransport,
        }),
    };
  }

  return {
    send: () =>
      mcpCall(
        connection.server,
        { name: tool.name, description: tool.description, parameters: {}, source: "mcp", remoteName: tool.remoteName },
        args,
        signal,
        (json) => redactConnector(json, connection.value),
      ),
  };
}

async function authorizeGitHubSource(context: ExecutionContext, source: ExecutionSource) {
  if (source.threadId) await checkConnectorTurn(context.host, source, true);

  return context.run((store) => store.authorize(source));
}

/** Resolve native writes from trusted account metadata, never a worker or remote tool descriptor. */
async function resolveTool(
  context: ExecutionContext,
  source: ExecutionSource,
  account: AccountRow,
  name: string,
  download: boolean,
) {
  if (download) return slackDownloadTool(account);

  if (account.connector_type === "slack") {
    if (name === slackPostName(account)) return slackPostTool(account);

    if (name === slackEditName(account)) return slackEditTool(account);
  }

  const catalog =
    account.connector_type === "github_repository"
      ? githubRepositoryTools(account)
      : ordinaryTools(await context.catalog(source.userId, source.accountId));

  const tool = catalog.find((candidate) => candidate.name === name);

  if (!tool || tool.remoteName === SLACK_DOWNLOAD_ACTION || slackWrite(tool.remoteName))
    throw new ConnectorFailure("Connector tool is unavailable");

  return tool;
}
