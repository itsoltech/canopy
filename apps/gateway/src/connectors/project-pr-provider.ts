import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { listOf, objectOf, str, type JsonValue } from "@canopy/domain/json";
import { Code, ConnectError } from "@connectrpc/connect";
import { CompatibilityCallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { Option, Schema } from "effect";
import type { McpConnection } from "../bots/types.ts";
import { canonicalPrUrl, type ProjectPrItem, type ProjectPrPage } from "../github/project-pr-page.ts";
import { projectPrStates, type ProjectPrState } from "../github/project-pr-state.ts";
import { pullRequestUrl } from "../github/repository-accounts.ts";
import { diagnostic, type SourceDiagnostic } from "../module-lists/diagnostics.ts";
import type { IssueToolCall } from "./issue-providers/common.ts";
import { githubLogin } from "./issue-providers/github-list.ts";
import { failurePage, IssueInvalidResponse, issuePayload } from "./issue-providers/list-common.ts";
import { acceptsArguments, auditedCall, type IssueReadAudit } from "./issue-read-transport.ts";
import {
  moduleReadSessions,
  ModuleReadToolMissing,
  type ModuleReadAdmit,
  type ModuleReadSessions,
} from "./module-read-session.ts";
import { redactConnector } from "./oauth.ts";
import type { AccountRow, Credentials } from "./records.ts";

type Connection = {
  row: AccountRow;
  value: Credentials;
  server: McpConnection;
  /** The account as stored now: its status and revision are checked before every provider call. */
  current: () => Promise<AccountRow>;
  audit: IssueReadAudit;
};

export type ProjectPrConnect = (owner: string, id: string) => Promise<Connection>;

type Identity = { owner: string; id: string; revision: string; repository: string };

export interface ConnectorRequestedReviewer {
  kind: "user" | "team" | "other";
  key: string;
  label: string;
}

/** Actor metadata disclosed by the connector. Review decision and checks are never reported by its search. */
export interface ConnectorProjectPrItem extends ProjectPrItem {
  assignees: string[];
  requestedReviewers: ConnectorRequestedReviewer[];
  viewerRelations: string[];
  unknownFields: string[];
}

export interface ConnectorProjectPrPage extends ProjectPrPage {
  items: ConnectorProjectPrItem[];
  diagnostics: SourceDiagnostic[];
  viewerLogin: string;
  supportedFilters: string[];
}

const SEARCH_SIZE = 50;
const ACTOR_LIMIT = 32;
const teamSlug = /^[a-z\d][\w.-]{0,99}$/i;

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

const Search = Schema.decodeUnknownOption(
  Schema.Struct({
    items: Schema.Array(Schema.Json),
    total_count: Schema.optional(Schema.Number),
    incomplete_results: Schema.optional(Schema.Boolean),
  }),
);

const logins = (people: readonly JsonValue[]) => {
  const found = people.flatMap((person) => {
    const login = str(objectOf(person)["login"]);

    return githubLogin.test(login) ? [login] : [];
  });

  return [...new Set(found)].slice(0, ACTOR_LIMIT);
};

/** Optional actor fields are read leniently: a missing field stays unknown and never fails the row. */
function actors(value: JsonValue, repository: string) {
  const row = objectOf(value);
  const owner = repository.split("/")[0] ?? "";
  const hasAssignees = row["assignees"] !== undefined || row["assignee"] !== undefined;
  const hasReviewers = row["requested_reviewers"] !== undefined;

  const teams = listOf(row["requested_teams"]).flatMap((team) => {
    const slug = str(objectOf(team)["slug"]);
    const org = str(objectOf(objectOf(team)["organization"])["login"]) || owner;
    const key = `${org}/${slug}`.toLowerCase();

    return teamSlug.test(slug) && githubLogin.test(org)
      ? [{ kind: "team" as const, key, label: `${org}/${slug}` }]
      : [];
  });

  const users = logins(listOf(row["requested_reviewers"])).map((login) => ({
    kind: "user" as const,
    key: login.toLowerCase(),
    label: login,
  }));

  return {
    hasAssignees,
    hasReviewers,
    assignees: hasAssignees ? logins([row["assignee"] ?? null, ...listOf(row["assignees"])]) : [],
    requestedReviewers: [...users, ...teams].slice(0, ACTOR_LIMIT),
  };
}

type Hit = NonNullable<ReturnType<typeof fromPull>>;

function fromPull(repository: string, value: JsonValue, state: ProjectPrState = "all") {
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
    ...actors(value, repository),
  };
}

/** Proven relations only. Anything the payload or viewer lookup did not establish is listed as unknown. */
function withViewer(hit: Hit, viewer: string): ConnectorProjectPrItem {
  const { hasAssignees, hasReviewers, ...item } = hit;
  const me = viewer.toLowerCase();
  const unknownFields = ["review_decision", "checks_state"];
  const viewerRelations: string[] = [];

  const relation = (known: boolean, field: string, name: string, proven: boolean) => {
    if (!me || !known) unknownFields.push(field);
    else if (proven) viewerRelations.push(name);
  };

  relation(item.author !== "", "viewer_authored", "authored", item.author.toLowerCase() === me);
  relation(
    hasAssignees,
    "viewer_assigned",
    "assigned",
    item.assignees.some((login) => login.toLowerCase() === me),
  );
  relation(
    hasReviewers,
    "viewer_review_requested",
    "review_requested",
    item.requestedReviewers.some((reviewer) => reviewer.kind === "user" && reviewer.key === me),
  );

  if (!hasAssignees) unknownFields.push("assignees");

  if (!hasReviewers) unknownFields.push("requested_reviewers");

  return { ...item, viewerRelations, unknownFields };
}

const unavailable = () => new ConnectError("The GitHub connector does not offer this read.", Code.Unimplemented);

const changed = () => new ConnectError("GitHub connector access changed.", Code.FailedPrecondition);

interface PrReader {
  call: IssueToolCall;
  has: (name: string) => boolean;
  /** The verified viewer login from a checked read-only `get_me`, or empty. Looked up once per session. */
  viewer: () => Promise<string>;
}

async function readOnly<T>(
  connect: ProjectPrConnect,
  identity: Identity,
  signal: AbortSignal,
  task: (reader: PrReader) => Promise<T>,
  sessions: ModuleReadSessions = moduleReadSessions,
) {
  signal.throwIfAborted();
  const connection = await connect(identity.owner, identity.id);

  if (connection.row.connector_type !== "github" || String(connection.row.revision) !== identity.revision)
    throw changed();
  const { owner, id: accountId, revision } = identity;

  return sessions.use(
    { owner, accountId, revision, scope: "project-prs" },
    connection.server,
    signal,
    signal,
    async (lease) => {
      const tools = await lease.tools(signal);
      const has = (name: string) => tools.has(name);

      const call: IssueToolCall = async (name, args) => {
        if (!has(name)) throw unavailable();
        signal.throwIfAborted();

        // The live account, its revision and the current descriptor decide once the call holds its permit.
        const admit: ModuleReadAdmit = async (tool) => {
          if (!acceptsArguments(tool, args, false)) throw unavailable();
          const row = await connection.current().catch(() => undefined);

          if (
            !row ||
            row.connector_type !== "github" ||
            row.status !== "connected" ||
            String(row.revision) !== revision
          )
            throw changed();
          signal.throwIfAborted();
        };

        const result = await auditedCall(name, connection.audit, admit, (admitted) =>
          lease.call(name, args, signal, admitted),
        ).catch((cause) => {
          throw cause instanceof ModuleReadToolMissing ? unavailable() : cause;
        });

        const json = JSON.stringify(result);
        const safe = redactConnector(json, connection.value);

        return safe === json ? result : CompatibilityCallToolResultSchema.parse(JSON.parse(safe));
      };

      const lookup = () =>
        call("get_me", {})
          .then(issuePayload)
          .then((data) => {
            const login = str(objectOf(data)["login"]);

            return githubLogin.test(login) ? login : "";
          })
          .catch(() => "");

      const viewer = () => (has("get_me") ? lease.memo("github:viewer", lookup) : Promise.resolve(""));

      return task({ call, has, viewer });
    },
  );
}

async function search(call: IssueToolCall, repository: string, state: ProjectPrState, number = 0) {
  const query = [`repo:${repository}`, "is:pr", projectPrStates[state].search, number || ""].filter(Boolean).join(" ");

  const response = await call("search_pull_requests", { query, sort: "updated", order: "desc", perPage: SEARCH_SIZE });
  const result = Option.getOrUndefined(Search(issuePayload(response)));

  if (!result) throw new IssueInvalidResponse();

  const items = result.items.slice(0, SEARCH_SIZE).flatMap((value) => {
    const hit = fromPull(repository, value, state);

    return hit && (state === "all" || hit.state === state) ? [hit] : [];
  });

  const total = result.total_count ?? result.items.length;
  const kept = Math.min(result.items.length, SEARCH_SIZE);

  return { items, incomplete: !!result.incomplete_results, omitted: total > kept ? total - kept : 0 };
}

function supportedFilters(viewer: string, items: readonly Hit[]) {
  const reviewers = items.length > 0 && items.every((item) => item.hasReviewers);

  return [
    "state",
    "query",
    "repository",
    ...(viewer ? ["involvement:authored", "involvement:assigned"] : []),
    ...(viewer && reviewers ? ["involvement:review_requested"] : []),
  ];
}

function legacyState(state: string) {
  return state === "rate_limited" || state === "unsupported" ? state : "unavailable";
}

/** Caller cancellation and a changed scope propagate; every other failure becomes a structured source cause. */
function failedPage(cause: unknown, signal: AbortSignal, now: number, repository: string): ConnectorProjectPrPage {
  if (signal.aborted && !(signal.reason instanceof DOMException && signal.reason.name === "TimeoutError")) throw cause;

  if (cause instanceof ConnectError && cause.code === Code.FailedPrecondition) throw cause;
  const failed = failurePage(cause instanceof Error ? cause : undefined, now, repository);
  const diagnostics = failed.diagnostics ?? [];
  const tool = diagnostics.some((entry) => entry.reason === "tool_unavailable");

  return {
    items: [],
    state: tool ? "unsupported" : legacyState(failed.state),
    ...(failed.retryAt && { retryAt: failed.retryAt }),
    diagnostics,
    viewerLogin: "",
    supportedFilters: [],
  };
}

export async function connectorProjectPrPage(
  connect: ProjectPrConnect,
  identity: Identity,
  state: ProjectPrState,
  now: () => number,
  signal: AbortSignal,
): Promise<ConnectorProjectPrPage> {
  const { repository } = identity;
  let page;

  try {
    page = await readOnly(connect, identity, signal, async (reader) => {
      if (!reader.has("search_pull_requests")) return undefined;
      const [found, viewer] = await Promise.all([search(reader.call, repository, state), reader.viewer()]);

      return { ...found, viewer };
    });
  } catch (cause) {
    return failedPage(cause, signal, now(), repository);
  }

  if (!page)
    return {
      items: [],
      state: "unsupported",
      diagnostics: [diagnostic("tool_unavailable", { subject: repository })],
      viewerLogin: "",
      supportedFilters: [],
    };

  const diagnostics = [
    ...(page.incomplete
      ? [diagnostic("search_incomplete", { subject: repository, unit: "pages", affectedCount: 1 })]
      : []),
    ...(page.omitted
      ? [
          diagnostic("page_limit", {
            subject: repository,
            unit: "rows",
            affectedCount: SEARCH_SIZE,
            omittedCount: page.omitted,
          }),
        ]
      : []),
  ];

  const partial = page.incomplete || page.omitted > 0;

  return {
    items: page.items.map((hit) => withViewer(hit, page.viewer)),
    state: partial ? "partial" : "ready",
    verifiedAt: timestampFromDate(new Date(now())),
    ...(partial && { detail: "Showing the most recently updated pull requests from the connector." }),
    diagnostics,
    viewerLogin: page.viewer,
    supportedFilters: supportedFilters(page.viewer, page.items),
  };
}

export async function verifyConnectorProjectPr(
  connect: ProjectPrConnect,
  identity: Identity,
  number: number,
  signal: AbortSignal,
) {
  const item = await readOnly(connect, identity, signal, async ({ call, has }) => {
    const [owner, repo] = identity.repository.split("/");

    if (has("pull_request_read"))
      return fromPull(
        identity.repository,
        issuePayload(await call("pull_request_read", { method: "get", owner, repo, pullNumber: number })),
      );

    if (!has("search_pull_requests")) return undefined;

    return (await search(call, identity.repository, "all", number)).items.find((row) => row.number === number);
  });

  if (item?.number !== number) throw new ConnectError("Pull request not found.", Code.NotFound);

  return item.url;
}
