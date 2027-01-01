import { create } from "@bufbuild/protobuf";
import { MentionSchema, Provider, ui, type connectors } from "@canopy/contracts";
import { issueMention, mentionPlaceholder } from "@canopy/domain";
import type { JsonObject, JsonValue } from "@canopy/domain";
import { objectOf, str } from "@canopy/domain/json";
import { fakeConnector } from "./connector.ts";
import type { ScriptedTestGateway } from "./gateway.ts";

export type IssueFixture = ReturnType<typeof fakeConnector>;

export function issueMcp(
  catalog: () => { name: string; args: Record<string, string>; readOnly?: boolean }[],
  call: (name: string, args: JsonObject) => JsonValue,
  toolResponse?: (id: number | undefined) => Response | undefined | Promise<Response | undefined>,
) {
  return fakeConnector({
    response: (method, id) => {
      if (method === "tools/call") return toolResponse?.(id);

      if (method !== "tools/list") return;

      return Response.json({
        jsonrpc: "2.0",
        id,
        result: {
          tools: catalog().map(({ name, args, readOnly = true }) => ({
            name,
            annotations: { readOnlyHint: readOnly },
            inputSchema: {
              type: "object",
              properties: Object.fromEntries(Object.entries(args).map(([field, type]) => [field, { type }])),
            },
          })),
        },
      });
    },
    call: (name, args) => call(name, objectOf(args)),
  });
}

export async function connectIssueMcp(
  gateway: ScriptedTestGateway,
  fake: IssueFixture,
  connectorType = "linear",
  name = connectorType,
) {
  const { api } = gateway;

  const account = (
    await api.saveConnectorAccount({
      connectorType,
      name,
      url: fake.url,
      ...(connectorType === "atlassian" ? { authKind: "oauth" } : { authKind: "headers", token: fake.secret }),
    })
  ).account!;

  if (connectorType !== "atlassian") return account;
  const browserBinding = crypto.randomUUID().replaceAll("-", "");

  const { authorizationUrl } = await api.beginConnectorOAuth({
    accountId: account.id,
    browserBinding,
    redirectUri: "http://127.0.0.1:19111/api/connectors/oauth/callback",
  });

  const reply = await fetch(authorizationUrl, { redirect: "manual" });
  const callback = new URL(reply.headers.get("location")!);

  const completed = await api.completeConnectorOAuth({
    state: callback.searchParams.get("state")!,
    code: callback.searchParams.get("code")!,
    browserBinding,
  });

  if (!completed.account) throw new Error(completed.error);

  return completed.account;
}

export const issueTime = "2026-10-24T12:15:00Z";
export const issueProject = "92851447-efca-4b79-a750-f3e623d3e79a";

export function linearRow(n: number, type = "started", user = "test", when = issueTime) {
  return {
    id: String(n),
    identifier: `LIN-${n}`,
    url: `https://linear.app/engineering/issue/LIN-${n}`,
    title: `Issue ${n}`,
    status: "Custom workflow",
    state: { name: "Custom workflow", type },
    updatedAt: when,
    assignee: { id: user, name: user },
    projectId: issueProject,
  };
}

export const linearTool = {
  name: "list_issues",
  args: { limit: "number", state: "string", assignee: "string", query: "string", cursor: "string", project: "string" },
};

export function linearMcp(rows: ReturnType<typeof linearRow>[], who = "test") {
  return issueMcp(
    () => [
      linearTool,
      { name: "get_issue", args: { id: "string" } },
      {
        name: "get_project",
        args: { query: "string" },
      },
    ],
    (tool, args) => {
      if (tool === "get_issue") return rows.find((row) => row.identifier === args["id"]) ?? null;

      if (tool === "get_project") return { id: args["query"] ?? "" };

      const filtered = rows.filter(
        (row) =>
          (!args["state"] || row.state.type === args["state"]) &&
          (!args["assignee"] || row.assignee.id === (args["assignee"] === "me" ? who : args["assignee"])) &&
          (!args["project"] || row.projectId === args["project"]) &&
          (!args["query"] || row.identifier.includes(str(args["query"]))),
      );

      const offset = Number(args["cursor"] || 0);
      const issues = filtered.slice(offset, offset + Number(args["limit"]));
      const hasNextPage = offset + issues.length < filtered.length;

      return { issues, hasNextPage, ...(hasNextPage && { cursor: String(offset + issues.length) }) };
    },
  );
}

/** Use only the workspace and account identities the Issues page supplied to the composer. */
export function issueStart(row: connectors.IssueListItem, source = row.source!) {
  const { projectId, workspaceId } = row.workspaces.find((match) => match.sourceId === source.sourceId)!.workspace!;

  const mention = issueMention(
    create(ui.IssueSearchMatchSchema, {
      accountId: source.accountId,
      provider: source.provider,
      key: row.key,
      title: row.title,
      description: row.description,
      status: row.status,
      url: row.url,
    }),
  );

  const initialMessage = mentionPlaceholder(mention);

  return {
    projectId,
    workspaceId,
    provider: Provider.CODEX,
    initialMessage,
    initialMentions: [create(MentionSchema, { ...mention, end: initialMessage.length })],
    clientRequestId: crypto.randomUUID(),
  };
}
