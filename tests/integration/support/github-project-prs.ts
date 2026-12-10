import { ConnectError } from "@connectrpc/connect";
import { Schema, Effect } from "effect";
import { SqlClient } from "effect/sql";
import { projectTransaction } from "../../../apps/gateway/src/config-sync/project-records.ts";
import { fakeConnector } from "./connector.ts";
import type { ScriptedTestGateway } from "./gateway.ts";
import { githubPrData } from "./github-pr.ts";
import { readFixture } from "./github-read.ts";

export const projectPrRepository = "itsoltech/canopy";
const url = (number: number) => `https://github.com/${projectPrRepository}/pull/${number}`;

interface BrowseRepo {
  name: string;
  after: string;
  states: string[];
}

interface ProjectPrFixtureOptions {
  repositories?: string[];
  draft?: (number: number) => boolean;
  metadata?: (number: number) => Record<string, Schema.Json>;
  metadataErrors?: (number: number) => readonly (readonly string[])[];
}

export function projectPrFixture(
  numbers: number[] = [1, 2, 3],
  stateOf: (number: number) => "OPEN" | "MERGED" | "CLOSED" = () => "OPEN",
  options: ProjectPrFixtureOptions = {},
) {
  const list = "CanopyProjectPullRequests";
  const resolve = "CanopyResolveProjectPullRequest";
  const linked = "CanopyProjectLinkedPullRequests";

  const repositories = (options.repositories ?? [projectPrRepository]).map((full_name, i) => ({
    id: 777 + i,
    full_name,
    private: true,
    permissions: { pull: true, push: true },
  }));

  const browseRequests: BrowseRepo[][] = [];
  const linkedRequests: number[][] = [];
  let onBrowse: (reads: BrowseRepo[]) => Response | undefined | Promise<Response | undefined> = () => undefined;
  let onCatalogue: (user: number) => Response | undefined | Promise<Response> = () => undefined;
  let paged = false;
  let unavailable = false;
  let listUnavailable = false;
  let suspended = false;
  let notModified = 0;
  const restStates: string[] = [];
  const read = Schema.decodeUnknownSync(Schema.Int);
  const calls = new Map<string, number>();
  const denied = new Set<string>();

  const row = (number: number, name: string) => ({
    ...githubPrData(number, stateOf(number), options.draft?.(number) ?? false),
    title: `Native title ${number}`,
    viewerDidAuthor: false,
    reviewDecision: "APPROVED",
    assignees: { nodes: [], pageInfo: { hasNextPage: false } },
    reviewRequests: { nodes: [], pageInfo: { hasNextPage: false } },
    url: `https://github.com/${name}/pull/${number}`,
    updatedAt: new Date(Date.UTC(2026, 11, 6, 0, number)).toISOString(),
    ...options.metadata?.(number),
  });

  const repository = (name: string) => ({
    databaseId: repositories.find((repo) => repo.full_name === name)?.id,
    nameWithOwner: name === projectPrRepository ? "Itsoltech/Canopy" : name,
  });

  const rateLimit = { cost: 1, remaining: 4900, resetAt: new Date(Date.now() + 60_000).toISOString() };

  const names = (variables: Schema.JsonObject) =>
    Object.keys(variables)
      .filter((key) => /^owner\d+$/.test(key))
      .map((key) => {
        const index = key.slice(5);

        return { index, name: `${variables[key]}/${variables[`name${index}`]}` };
      });

  const fixture = readFixture(
    async (query, variables) => {
      const operation = [list, resolve, linked].find((kind) => query.includes(kind));

      if (!operation) return;
      calls.set(operation, (calls.get(operation) ?? 0) + 1);

      if (operation === resolve) {
        const name = `${variables["owner"]}/${variables["name"]}`;
        const number = read(variables["number"]);

        return Response.json({
          data: {
            repository: { ...repository(name), pullRequest: numbers.includes(number) ? row(number, name) : null },
            rateLimit,
          },
        });
      }

      if (operation === linked) {
        const queried: number[] = [];

        const aliases = names(variables).map(({ name, index }) => {
          const pulls = [...query.matchAll(/(linked\d+):pullRequest\(number: \$number(\d+)\)/g)].flatMap((match) => {
            const alias = match[1];
            const key = match[2];

            if (!alias || !key?.endsWith(index)) return [];
            const number = read(variables[`number${key}`]);
            queried.push(number);

            return [[alias, numbers.includes(number) ? row(number, name) : null]];
          });

          return [`r${index}`, { ...repository(name), ...Object.fromEntries(pulls) }];
        });

        linkedRequests.push(queried);

        return Response.json({ data: { ...Object.fromEntries(aliases), rateLimit } });
      }

      const decoded = names(variables).map(({ name, index }) => ({
        index,
        name,
        after: String(variables[`after${index}`] ?? ""),
        states: Schema.decodeUnknownSync(Schema.Array(Schema.String))(variables[`states${index}`]).slice(),
      }));

      browseRequests.push(decoded.map(({ name, after, states }) => ({ name, after, states })));
      const overridden = await onBrowse(decoded);

      if (overridden) return overridden;

      if (listUnavailable || (unavailable && decoded.some(({ after }) => !!after)))
        return Response.json({ errors: [{ type: "INTERNAL" }] });

      const errors: { type: string; path: (string | number)[] }[] = decoded.flatMap(({ index, name }) =>
        denied.has(name) ? [{ type: "NOT_FOUND", path: [`r${index}`] }] : [],
      );

      const data = Object.fromEntries(
        decoded.map(({ name, index, states, after }) => {
          if (denied.has(name)) return [`r${index}`, null];
          const scoped = numbers.filter((number) => states.includes(stateOf(number))).sort((a, b) => b - a);
          const offset = Number(after || 0);
          const page = scoped.slice(offset, offset + 30);
          const next = paged || offset + page.length < scoped.length;

          for (const [i, number] of page.entries())
            for (const path of options.metadataErrors?.(number) ?? [])
              errors.push({ type: "FORBIDDEN", path: [`r${index}`, "pulls", "nodes", i, ...path] });

          return [
            `r${index}`,
            {
              ...repository(name),
              pulls: {
                nodes: page.map((number) => row(number, name)),
                pageInfo: { hasNextPage: next, endCursor: next ? String(offset + page.length) : null },
              },
            },
          ];
        }),
      );

      return Response.json({ data: { ...data, rateLimit }, ...(errors.length && { errors }) });
    },
    (request, user) => {
      const url = new URL(request.url);

      if (url.pathname === "/user/installations") {
        const response = onCatalogue(user);

        if (response) return response;
      }

      if (/^\/user\/installations\/\d+\/repositories$/.test(url.pathname))
        return Response.json({ total_count: repositories.length, repositories });

      if (suspended && url.pathname === "/user/installations")
        return Response.json({
          total_count: 1,
          installations: [
            {
              id: 444,
              account: { login: "itsoltech", type: "Organization" },
              repository_selection: "selected",
              permissions: { pull_requests: "read" },
              suspended_at: "2026-11-01T00:00:00Z",
            },
          ],
        });

      if (url.pathname !== `/repos/${projectPrRepository}/pulls`) return;
      restStates.push(url.searchParams.get("state") ?? "");
      const etag = '"project-pulls"';

      if (request.headers.get("if-none-match") === etag) {
        notModified++;

        return new Response(null, { status: 304, headers: { etag } });
      }

      return Response.json(
        numbers.map((number) => ({
          number,
          title: `REST pull request ${number}`,
          state: "open",
          head: { ref: "test" },
          base: { ref: "dev", repo: { id: 777 } },
          user: { login: "test" },
          updated_at: row(number, projectPrRepository).updatedAt,
        })),
        { headers: { etag } },
      );
    },
  );

  return {
    ...fixture,
    browseRequests,
    linkedRequests,
    listCalls: () => calls.get(list) ?? 0,
    resolveCalls: () => calls.get(resolve) ?? 0,
    get notModified() {
      return notModified;
    },
    restStates,
    fallback() {
      listUnavailable = true;
    },
    partial() {
      paged = true;
      unavailable = true;
    },
    suspendInstallation() {
      suspended = true;
    },
    deny(repository: string) {
      denied.add(repository);
    },
    catalogueWith(read: typeof onCatalogue) {
      onCatalogue = read;
    },
    browseWith(read: typeof onBrowse) {
      onBrowse = read;
    },
  };
}

export async function prWorkspace(
  gw: ScriptedTestGateway,
  path: string,
  projectId = "",
  name = "PR project",
  repository = projectPrRepository,
) {
  const project = projectId || (await gw.api.createProject({ name })).project!.id;

  const workspace = (await gw.api.createWorkspace({ projectId: project, workerId: gw.workerId, rootPath: path }))
    .workspace!.id;

  await gw.runtime.runPromise(
    Effect.flatMap(SqlClient.SqlClient, (sql) =>
      projectTransaction(
        sql,
        sql`UPDATE project_workspaces SET git_origin=${`github.com/${repository}`} WHERE id=${workspace}`,
      ),
    ),
  );

  return { projectId: project, workspaceId: workspace };
}

export function projectPrMcp() {
  const row = (number: number) => ({
    number,
    title: `Connector title ${number}`,
    state: "open",
    html_url: url(number),
    updated_at: new Date(Date.UTC(2026, 11, 6, 0, number)).toISOString(),
  });

  return fakeConnector({
    response: (method, id) =>
      method === "tools/list"
        ? Response.json({
            jsonrpc: "2.0",
            id,
            result: {
              tools: ["search_pull_requests", "pull_request_read", "pull_request_write"].map((name) => ({
                name,
                inputSchema: { type: "object" },
                annotations: { readOnlyHint: !name.endsWith("_write") },
              })),
            },
          })
        : undefined,
    call: (name) =>
      name === "pull_request_read"
        ? row(4)
        : { total_count: 3, items: [row(3), row(4), { ...row(5), html_url: "https://example.test/other/pull/5" }] },
  });
}

export async function connectProjectPrMcp(
  gw: ScriptedTestGateway,
  mcp: ReturnType<typeof projectPrMcp>,
  projectId: string,
) {
  const saved = (
    await gw.api.saveConnectorAccount({
      connectorType: "github",
      name: "Repository read",
      authKind: "headers",
      url: mcp.url,
      token: mcp.secret,
    })
  ).account!;

  return (
    await gw.api.setConnectorAccess({ accountId: saved.id, expectedRevision: saved.revision, projectIds: [projectId] })
  ).account!;
}

export const prErrorCode = (request: Promise<unknown>) =>
  request.then(
    () => undefined,
    (cause: unknown) => ConnectError.from(cause).code,
  );
