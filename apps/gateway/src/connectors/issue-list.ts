import { clone, create } from "@bufbuild/protobuf";
import { connectors } from "@canopy/contracts";
import { isEntityId } from "@canopy/domain/computers";
import { Code, ConnectError } from "@connectrpc/connect";
import { Option, Schema } from "effect";
import { waitForRead } from "../github/client.ts";
import type { GitHubAccounts } from "../github/accounts.ts";
import { nativeIssuePages } from "../github/issue-list.ts";
import { changedModuleList, ModuleSnapshots } from "../module-lists/snapshot.ts";
import { readSourcePages } from "../module-lists/source-pages.ts";
import { issueStatuses, mergeIssues, type ReadIssuePage } from "./issue-list-merge.ts";
import { githubMcpIssuePage } from "./issue-providers/github-list.ts";
import { jiraIssuePages } from "./issue-providers/jira-list.ts";
import { linearIssuePages } from "./issue-providers/linear-list.ts";
import {
  failurePage,
  issuePage,
  MAX_REPOSITORIES,
  type IssueFilters,
  type IssuePage,
} from "./issue-providers/list-common.ts";
import { withIssueReader } from "./issue-read-transport.ts";
import { issueScopeRevision, type IssueScope, type IssueSource } from "./owner-issue-sources.ts";
import { revalidateIssuePage, type IssueAccess } from "./issue-list-validation.ts";

const SOURCE_BUDGET = 24;
const ROW_LIMIT = 1500;
const HOME_BUDGET_MS = 8_000;
const readState = Schema.decodeUnknownOption(Schema.Literals(["open", "closed", "all", "unknown"]));
const userFilter = /^user:[^\s\p{Cc}]{1,128}$/u;

function filtersOf(request: connectors.ListIssuesRequest) {
  const { projectId, sourceId } = request;

  for (const id of [projectId, sourceId])
    if (id && (!isEntityId(id) || id.includes("~")))
      throw new ConnectError("Choose a project and source for this issue list.", Code.InvalidArgument);

  const state = Option.getOrUndefined(readState(request.state || "all"));
  const assignee = request.assignee === "all" ? "" : request.assignee;
  const query = request.query.trim();

  if (
    !state ||
    request.query.length > 256 ||
    (!["", "me", "unassigned"].includes(assignee) && (!sourceId || !userFilter.test(assignee)))
  )
    throw new ConnectError("Choose a valid issue filter and a query of up to 256 characters.", Code.InvalidArgument);

  return { state, assignee, query };
}

function combinePages(pages: IssuePage[], truncated = false): IssuePage {
  const items = pages.flatMap((page) => page.items);
  const retry = pages.find((page) => page.state === "rate_limited");

  if (retry) return { ...retry, items };
  const failed = pages.find((page) => page.state !== "ready");

  if (failed && !items.length) return failed;

  return issuePage(items, !failed && !truncated);
}

function hasSourceRotations(before: IssueScope, after: IssueScope, github: GitHubAccounts) {
  return (
    issueScopeRevision(before, false) === issueScopeRevision(after, false) &&
    before.sources.every((source, i) => {
      const current = after.sources[i];

      return (
        current &&
        (current.revision === source.revision ||
          (source.source.kind === "native" &&
            github.access.rotated(source.source.accountId, source.revision, current.revision)))
      );
    })
  );
}

export class OwnerIssueList {
  readonly #snapshots;

  constructor(
    readonly access: IssueAccess,
    readonly github: GitHubAccounts,
  ) {
    this.#snapshots = new ModuleSnapshots<connectors.IssueListItem, connectors.IssueSourceStatus>(() =>
      github.http.now(),
    );
  }

  async list(
    owner: string,
    audience: () => Promise<string>,
    request: connectors.ListIssuesRequest,
    caller: AbortSignal,
  ) {
    const filters = filtersOf(request);
    const { projectId, sourceId, cursor } = request;
    const limit = Math.min(request.limit || 30, 100);
    const authority = await audience();
    const binding = JSON.stringify([authority, projectId, sourceId, filters, limit]);

    const scope = async () =>
      this.access.scope(owner, projectId.toLowerCase(), sourceId.toLowerCase()).catch((cause) => {
        if (cursor && cause instanceof ConnectError && cause.code === Code.NotFound) throw changedModuleList();
        throw cause;
      });

    let selected = await scope();
    let revision = issueScopeRevision(selected);

    const check = async () => {
      caller.throwIfAborted();

      if (authority !== (await audience()) || revision !== issueScopeRevision(await scope())) throw changedModuleList();
    };

    if (cursor) {
      const page = this.#snapshots.resume(owner, binding, revision, cursor, limit);
      const signal = AbortSignal.any([caller, AbortSignal.timeout(HOME_BUDGET_MS)]);
      await revalidateIssuePage(this.github, this.access, owner, selected, page, check, signal);
      await check();

      return clone(connectors.ListIssuesResponseSchema, create(connectors.ListIssuesResponseSchema, page));
    }

    const signal = AbortSignal.any([caller, AbortSignal.timeout(HOME_BUDGET_MS)]);
    const read = () => this.#read(owner, selected.sources, filters, !projectId, check, signal);
    let pages = await read();
    const current = await scope();
    const currentRevision = issueScopeRevision(current);

    if (authority !== (await audience())) throw changedModuleList();

    if (revision !== currentRevision) {
      if (!hasSourceRotations(selected, current, this.github)) throw changedModuleList();
      caller.throwIfAborted();
      selected = current;
      revision = currentRevision;
      pages = await read();
    }

    const matching = pages.map(({ source, page }) => ({
      source,
      page: { ...page, items: page.items.filter((row) => filters.state === "all" || row.state === filters.state) },
    }));

    const rows = mergeIssues(matching, selected.workspaces, new Map(selected.repositoryIds));
    const statuses = issueStatuses(pages, this.github.http.now());

    if (rows.length > ROW_LIMIT)
      for (const source of statuses) if (source.status?.state === "ready") source.status.state = "partial";
    await check();
    const page = this.#snapshots.start(owner, binding, revision, rows.slice(0, ROW_LIMIT), statuses, limit);

    return clone(connectors.ListIssuesResponseSchema, create(connectors.ListIssuesResponseSchema, page));
  }

  async #read(
    owner: string,
    sources: IssueSource[],
    filters: IssueFilters,
    allProjects: boolean,
    check: () => Promise<void>,
    signal: AbortSignal,
  ): Promise<ReadIssuePage[]> {
    const pages = await readSourcePages(sources, async (source) => {
      const now = () => this.github.http.now();

      if (source.status !== "connected")
        return [{ source, page: { items: [], state: source.status === "partial" ? "partial" : "reconnect_required" } }];

      if (sources.indexOf(source) >= SOURCE_BUDGET) return [{ source, page: issuePage([], false) }];

      const result = await this.#readSource(owner, source, filters, allProjects, check, signal).catch((cause) => [
        failurePage(cause instanceof Error ? cause : undefined, now()),
      ]);

      return (result.length ? result : [issuePage([])]).map((page) => ({
        source,
        page: signal.aborted && page.state === "unavailable" ? issuePage(page.items, false) : page,
      }));
    });

    return pages.flat();
  }

  async #readSource(
    owner: string,
    entry: IssueSource,
    filters: IssueFilters,
    allProjects: boolean,
    check: () => Promise<void>,
    signal: AbortSignal,
  ): Promise<IssuePage[]> {
    const { source } = entry;
    const id = source.accountId;
    const now = () => this.github.http.now();
    const repositories = entry.repositories.slice(0, MAX_REPOSITORIES);
    const truncated = repositories.length < entry.repositories.length;
    await check();
    signal.throwIfAborted();

    if (source.kind === "native") {
      await waitForRead(this.github.access.token(id), signal);
      await check();

      return [
        combinePages(
          await nativeIssuePages(this.github, { id, login: entry.login, repositories }, filters, check, signal),
          truncated,
        ),
      ];
    }

    const connection = await waitForRead(this.access.connect(owner, id), signal);

    if (String(connection.row.revision) !== entry.revision || connection.row.connector_type !== source.provider)
      throw changedModuleList();

    return withIssueReader(
      connection,
      signal,
      check,
      (tool, outcome) => this.access.audit(owner, id, tool, outcome),
      async (reader) => {
        switch (source.provider) {
          case "linear":
            return [
              combinePages(
                await linearIssuePages(reader, filters, allProjects ? [""] : entry.selectedProjects.slice(0, 8), now),
                entry.selectedProjects.length > 8,
              ),
            ];
          case "atlassian":
            return jiraIssuePages(reader, filters, now);
          case "github":
            return [
              combinePages(
                [
                  await githubMcpIssuePage(
                    reader,
                    filters,
                    repositories.map((row) => row.name),
                    allProjects,
                    now,
                  ),
                ],
                truncated,
              ),
            ];
          default:
            return [{ items: [], state: "unsupported" }];
        }
      },
    );
  }
}
