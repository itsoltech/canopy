import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { parseIssueUrl, type JsonValue } from "@canopy/domain";
import { isJsonArray, objectOf } from "@canopy/domain/json";
import { CompatibilityCallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { Option, Schema } from "effect";
import { uuid } from "../agent-environment/composition.ts";
import { listMcpTools, withMcp } from "../bots/mcp.ts";
import type { McpConnection } from "../bots/types.ts";
import { waitForRead } from "../github/client.ts";
import { graphErrors } from "../github/read-scope.ts";
import { repositoryName } from "../github/repository-accounts.ts";
import type { GitHubAccounts } from "../github/service.ts";
import { Invalid } from "../store/errors.ts";
import type { IssueAccount } from "./issue-access.ts";
import { issue, maybeText, payload, projectKey } from "./issue-providers/common.ts";
import { githubMention } from "./issue-providers/github.ts";
import { redactConnector } from "./oauth.ts";
import type { AccountRow, Credentials } from "./records.ts";

export type SuggestionCandidate = { issue: ui.IssueSearchMatch; priority: number };

const limit = 10;
const neutral = 3;

interface GitHubSource {
  repository: string;
  accountId: string;
  repositoryId: string;
  login: string;
}

const githubQuery = `query CanopyThreadSuggestions($owner: String!, $name: String!, $login: String!, $limit: Int!) {
  repository(owner: $owner, name: $name) {
    databaseId
    issues(first: $limit, filterBy: {assignee: $login, states: [OPEN]}, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes { number title state url }
    }
  }
  rateLimit { cost remaining resetAt }
}`;

const githubResult = Schema.decodeUnknownSync(
  Schema.Struct({
    data: Schema.Struct({
      repository: Schema.Struct({
        databaseId: Schema.Number,
        issues: Schema.Struct({ nodes: Schema.Array(Schema.Json) }),
      }),
    }),
  }),
);

const githubRow = Schema.decodeUnknownOption(
  Schema.Struct({ number: Schema.Number, title: Schema.String, url: Schema.String, state: Schema.Literal("OPEN") }),
);

export async function githubSuggestionCandidates(
  github: GitHubAccounts,
  source: GitHubSource,
  signal: AbortSignal,
): Promise<SuggestionCandidate[]> {
  const repository = repositoryName(source.repository);
  const [owner = "", name = ""] = repository.split("/");

  // The GitHub filter interprets special input such as "*" more broadly than an account login.
  if (!/^[a-z\d][a-z\d-]*$/i.test(source.login)) return [];

  const value = await github.prs.client.readUncached(
    source.accountId,
    { path: "/graphql", query: githubQuery, variables: { owner, name, login: source.login, limit } },
    signal,
  );

  if (graphErrors(value)) throw new Error("GitHub issue suggestions read failed");
  const result = githubResult(value).data.repository;

  if (String(result.databaseId) !== source.repositoryId) throw new Error("GitHub repository changed");

  return result.issues.nodes.slice(0, limit).flatMap((raw) => {
    const row = Option.getOrUndefined(githubRow(raw));

    const match =
      row && githubMention({ ...row, state: "open" }, "issue", { repository, origin: "https://github.com" });

    return match
      ? [
          {
            issue: create(ui.IssueSearchMatchSchema, {
              ...match,
              accountId: source.accountId,
              accountLabel: source.login,
              provider: "github",
            }),
            priority: neutral,
          },
        ]
      : [];
  });
}

interface LinearSource {
  account: IssueAccount;
  projectId: string;
  connection: { row: AccountRow; server: McpConnection; value: Credentials };
  granted: () => Promise<boolean>;
  audit: (tool: string, outcome: string) => Promise<void>;
}

const listIssues = "list_issues";

// Linear's catalog documents `project` as a name or ID and `assignee` as accepting "me".
const linearFilters = Schema.is(
  Schema.Struct({
    type: Schema.Literal("object"),
    properties: Schema.Struct({
      project: Schema.Struct({ type: Schema.Literal("string") }),
      assignee: Schema.Struct({ type: Schema.Literal("string") }),
      limit: Schema.Struct({ type: Schema.Literals(["number", "integer"]) }),
    }),
  }),
);

const linearRow = Schema.decodeUnknownOption(
  Schema.Struct({
    identifier: maybeText,
    id: maybeText,
    title: Schema.String,
    url: Schema.String,
    status: maybeText,
    state: Schema.optional(
      Schema.NullOr(Schema.Union([Schema.String, Schema.Struct({ name: maybeText, type: maybeText })])),
    ),
    projectId: maybeText,
    completedAt: maybeText,
    canceledAt: maybeText,
    archivedAt: maybeText,
    priority: Schema.optional(Schema.NullOr(Schema.Number)),
  }),
);

const terminal = /^(?:done|completed|closed|resolved|canceled|cancelled|duplicate|archived)$/i;
const linearPath = /^\/[a-z\d_-]+\/issue\/([^/]+)(?:\/[^/]+)?\/?$/i;

function linearCandidate(raw: JsonValue, source: LinearSource): SuggestionCandidate | undefined {
  const row = Option.getOrUndefined(linearRow(raw));

  if (!row || row.completedAt || row.canceledAt || row.archivedAt) return;

  if (row.projectId !== undefined && row.projectId?.toLowerCase() !== source.projectId.toLowerCase()) return;
  const key = row.identifier ?? row.id;
  const state = Schema.is(Schema.String)(row.state) ? { name: row.state } : row.state;
  const status = row.status?.trim() || state?.name?.trim();

  if (!key || !projectKey.test(key) || !status || terminal.test(status) || terminal.test(state?.type?.trim() ?? ""))
    return;
  const url = parseIssueUrl(row.url);

  if (url?.origin !== "https://linear.app" || linearPath.exec(url.pathname)?.[1]?.toLowerCase() !== key.toLowerCase())
    return;
  const match = issue(key, row.title, url, undefined, status);

  if (!match) return;

  return {
    issue: create(ui.IssueSearchMatchSchema, {
      ...match,
      accountId: source.account.id,
      accountLabel: source.account.name,
      provider: "linear",
    }),
    priority: row.priority === 1 || row.priority === 2 ? row.priority : neutral,
  };
}

async function linearGrantCurrent(source: Pick<LinearSource, "granted">, signal: AbortSignal): Promise<boolean> {
  signal.throwIfAborted();

  return waitForRead(source.granted(), signal);
}

async function checkLinearGrant(source: LinearSource, signal: AbortSignal) {
  if (!(await linearGrantCurrent(source, signal))) throw new Error("Linear issue access changed");
}

const projectTool = "get_project";
const projectPayload = Option.liftThrowable(payload);

const linearProjectInput = Schema.is(
  Schema.Struct({ properties: Schema.Struct({ query: Schema.Struct({ type: Schema.Literal("string") }) }) }),
);

const linearProjectError = Schema.decodeUnknownOption(
  Schema.Tuple([Schema.Struct({ type: Schema.Literal("text"), text: Schema.String })]),
);

/** Validate a changed selection on Save by reading only the exact project named by the user. */
export async function verifyLinearSuggestionProject(
  source: Pick<LinearSource, "projectId" | "granted" | "audit"> & { server: McpConnection },
  signal: AbortSignal,
): Promise<"found" | "missing" | "unconfirmed"> {
  const changed = "Linear account access changed. Check the project grant and try again.";

  if (!(await linearGrantCurrent(source, signal))) throw new Invalid(changed);
  const responseLimit = new AbortController();
  const active = AbortSignal.any([signal, responseLimit.signal]);

  const result = await withMcp(
    source.server,
    active,
    async (client) => {
      const tools = await listMcpTools(client, source.server, active);
      const tool = tools.find((entry) => entry.remoteName === projectTool);

      if (!tool?.readOnly || !linearProjectInput(tool.parameters))
        throw new Error("Linear project verification is unavailable");
      await source.audit(projectTool, "started");

      if (!(await linearGrantCurrent(source, active))) return undefined;

      const result = await client
        .callTool({ name: projectTool, arguments: { query: source.projectId } }, undefined, {
          signal: active,
        })
        .catch(async (error) => {
          await source.audit(projectTool, "error");
          throw error;
        });

      await source.audit(projectTool, result.isError ? "error" : "completed");

      if (!(await linearGrantCurrent(source, active))) return undefined;

      if (result.isError) {
        const message = Option.getOrUndefined(linearProjectError(result.content));
        const detail = message?.[0].text.trim().toLowerCase().replace(/\.$/, "");

        if (detail === "project not found" || detail === `project ${source.projectId.toLowerCase()} not found`)
          return "missing";

        return "unconfirmed";
      }

      const data = objectOf(Option.getOrUndefined(projectPayload(result)));
      const project = data["project"];

      if (project === null) return "missing";
      const id = (project === undefined ? data : objectOf(project))["id"];

      return Schema.is(Schema.String)(id) && id.toLowerCase() === source.projectId.toLowerCase()
        ? "found"
        : "unconfirmed";
    },
    "tools/call",
    () => responseLimit.abort(),
  );

  if (result === undefined) throw new Invalid(changed);

  return result;
}

export async function linearSuggestionCandidates(
  source: LinearSource,
  signal: AbortSignal,
): Promise<SuggestionCandidate[]> {
  const { account, connection, projectId } = source;
  const { row, server } = connection;

  if (
    account.provider !== "linear" ||
    row.connector_type !== "linear" ||
    row.id !== account.id ||
    String(row.revision) !== account.revision ||
    !uuid(projectId)
  )
    throw new Error("Linear issue access changed");
  await checkLinearGrant(source, signal);
  const responseLimit = new AbortController();
  const active = AbortSignal.any([signal, responseLimit.signal]);

  return withMcp(
    server,
    active,
    async (client) => {
      await checkLinearGrant(source, active);
      const tools = await listMcpTools(client, server, active);
      const tool = tools.find((entry) => entry.remoteName === listIssues);

      if (!tool?.readOnly || !linearFilters(tool.parameters)) throw new Error("Linear issue filters are unavailable");

      const includeArchived =
        objectOf(objectOf(tool.parameters["properties"])["includeArchived"])["type"] === "boolean";

      await source.audit(listIssues, "started");
      await checkLinearGrant(source, active);

      const result = await client
        .callTool(
          {
            name: listIssues,
            arguments: {
              project: projectId,
              assignee: "me",
              limit,
              ...(includeArchived && { includeArchived: false }),
            },
          },
          undefined,
          { signal: active },
        )
        .catch(async (error) => {
          await source.audit(listIssues, "error");
          throw error;
        });

      await source.audit(listIssues, result.isError ? "error" : "completed");
      await checkLinearGrant(source, active);
      const json = JSON.stringify(result);

      if (Buffer.byteLength(json) > 1_000_000) throw new Error("Linear issue response is too large");
      const safe = redactConnector(json, connection.value);
      const data = payload(safe === json ? result : CompatibilityCallToolResultSchema.parse(JSON.parse(safe)));
      const rows = objectOf(data)["issues"];

      if (!isJsonArray(rows)) throw new Error("Invalid Linear issue list");

      return rows.slice(0, limit).flatMap((raw) => {
        const candidate = linearCandidate(raw, source);

        return candidate ? [candidate] : [];
      });
    },
    "tools/call",
    () => responseLimit.abort(),
  );
}
