import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { CompatibilityCallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { Option, Schema } from "effect";
import { listMcpTools, withMcp } from "../bots/mcp.ts";
import type { McpConnection } from "../bots/types.ts";
import { canonicalPrUrl, type ProjectPrPage } from "../github/project-pr-page.ts";
import { projectPrStates, type ProjectPrState } from "../github/project-pr-state.ts";
import { pullRequestUrl } from "../github/repository-accounts.ts";
import { payload, type IssueToolCall } from "./issue-providers/common.ts";
import { redactConnector } from "./oauth.ts";
import type { AccountRow, Credentials } from "./records.ts";

type Connection = { row: AccountRow; value: Credentials; server: McpConnection };

export type ProjectPrConnect = (owner: string, id: string) => Promise<Connection>;

type Identity = { owner: string; id: string; revision: string; repository: string };

const Pull = Schema.decodeUnknownOption(
  Schema.Struct({
    number: Schema.Int,
    title: Schema.String,
    html_url: Schema.String,
    updated_at: Schema.String,
    state: Schema.Literals(["open", "closed"]),
    user: Schema.optional(Schema.NullOr(Schema.Struct({ login: Schema.String }))),
    draft: Schema.optional(Schema.Boolean),
    merged: Schema.optional(Schema.Boolean),
    pull_request: Schema.optional(Schema.Struct({ merged_at: Schema.optional(Schema.NullOr(Schema.String)) })),
  }),
);

const Search = Schema.decodeUnknownSync(
  Schema.Struct({
    items: Schema.Array(Schema.Json),
    total_count: Schema.optional(Schema.Number),
    incomplete_results: Schema.optional(Schema.Boolean),
  }),
);

function fromPull(repository: string, value: Schema.Json, state: ProjectPrState = "all") {
  const row = Option.getOrUndefined(Pull(value));

  if (!row) return;

  // Provider result URLs are untrusted. Reject redirects, other hosts, issues and other repositories.
  let target;

  try {
    target = pullRequestUrl(row.html_url);
  } catch {
    return;
  }

  const updatedAt = new Date(row.updated_at);

  if (target.name.toLowerCase() !== repository || target.number !== row.number || !Number.isFinite(+updatedAt)) return;

  const merged =
    row.merged ?? (row.pull_request?.merged_at !== undefined ? !!row.pull_request.merged_at : state === "merged");

  const draft = row.draft ?? state === "draft";

  return {
    number: row.number,
    title: row.title.slice(0, 512),
    url: canonicalPrUrl(repository, row.number),
    updatedAt,
    state: merged ? "merged" : draft && row.state === "open" ? "draft" : row.state,
    author: (row.user?.login ?? "").slice(0, 100),
    checksState: "unavailable",
    reviewDecision: "",
  };
}

async function readOnly<T>(
  connect: ProjectPrConnect,
  identity: Identity,
  signal: AbortSignal,
  task: (call: IssueToolCall, names: ReadonlySet<string>) => Promise<T>,
) {
  signal.throwIfAborted();
  const connection = await connect(identity.owner, identity.id);

  if (connection.row.connector_type !== "github" || String(connection.row.revision) !== identity.revision)
    throw new ConnectError("GitHub connector access changed.", Code.FailedPrecondition);

  return withMcp(connection.server, signal, async (client) => {
    const tools = await listMcpTools(client, connection.server, signal);
    const names = new Set(tools.flatMap((tool) => (tool.readOnly && tool.remoteName ? [tool.remoteName] : [])));

    return task(async (name, args) => {
      if (!names.has(name))
        throw new ConnectError("The GitHub connector does not offer this read.", Code.Unimplemented);
      signal.throwIfAborted();
      const result = await client.callTool({ name, arguments: args }, undefined, { signal });
      const json = JSON.stringify(result);

      if (json.length > 1_000_000)
        throw new ConnectError("GitHub connector response is too large.", Code.ResourceExhausted);
      const safe = redactConnector(json, connection.value);

      return safe === json ? result : CompatibilityCallToolResultSchema.parse(JSON.parse(safe));
    }, names);
  });
}

async function search(call: IssueToolCall, repository: string, state: ProjectPrState, number = 0) {
  const size = 50;
  const query = [`repo:${repository}`, "is:pr", projectPrStates[state].search, number || ""].filter(Boolean).join(" ");

  const result = Search(
    payload(
      await call("search_pull_requests", {
        query,
        sort: "updated",
        order: "desc",
        perPage: size,
      }),
    ),
  );

  const items = result.items.slice(0, size).flatMap((value) => {
    const hit = fromPull(repository, value, state);

    return hit && (state === "all" || hit.state === state) ? [hit] : [];
  });

  return { items, partial: !!result.incomplete_results || (result.total_count ?? result.items.length) > size };
}

export async function connectorProjectPrPage(
  connect: ProjectPrConnect,
  identity: Identity,
  state: ProjectPrState,
  now: () => number,
  signal: AbortSignal,
): Promise<ProjectPrPage> {
  const page = await readOnly(connect, identity, signal, (call, names) =>
    names.has("search_pull_requests") ? search(call, identity.repository, state) : Promise.resolve(undefined),
  );

  if (!page) return { items: [], state: "unsupported" };

  return {
    items: page.items,
    state: page.partial ? "partial" : "ready",
    verifiedAt: timestampFromDate(new Date(now())),
    ...(page.partial && { detail: "Showing the most recently updated pull requests from the connector." }),
  };
}

export async function verifyConnectorProjectPr(
  connect: ProjectPrConnect,
  identity: Identity,
  number: number,
  signal: AbortSignal,
) {
  const item = await readOnly(connect, identity, signal, async (call, names) => {
    const [owner, repo] = identity.repository.split("/");

    if (names.has("pull_request_read"))
      return fromPull(
        identity.repository,
        payload(await call("pull_request_read", { method: "get", owner, repo, pullNumber: number })),
      );

    if (!names.has("search_pull_requests")) return undefined;

    return (await search(call, identity.repository, "all", number)).items.find((row) => row.number === number);
  });

  if (item?.number !== number) throw new ConnectError("Pull request not found.", Code.NotFound);

  return item.url;
}
