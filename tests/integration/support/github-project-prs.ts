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

export function projectPrFixture(
  numbers: number[] = [1, 2, 3],
  stateOf: (number: number) => "OPEN" | "MERGED" | "CLOSED" = () => "OPEN",
) {
  const list = "CanopyProjectPullRequests";
  const resolve = "CanopyResolveProjectPullRequest";
  let paged = false;
  let unavailable = false;
  let listUnavailable = false;
  let notModified = 0;
  const restStates: string[] = [];
  const read = Schema.decodeUnknownSync(Schema.Int);
  const calls = new Map<string, number>();

  const row = (number: number) => ({
    ...githubPrData(number, stateOf(number)),
    title: `Native title ${number}`,
    reviewDecision: "APPROVED",
    url: url(number),
    updatedAt: new Date(Date.UTC(2026, 11, 6, 0, number)).toISOString(),
  });

  const fixture = readFixture(
    (query, variables) => {
      const operation = query.includes(list) ? list : query.includes(resolve) ? resolve : "";

      if (!operation) return;
      calls.set(operation, (calls.get(operation) ?? 0) + 1);

      if (operation === list && (listUnavailable || (unavailable && variables["after"])))
        return Response.json({ errors: [{ type: "INTERNAL" }] });

      const stateArgument = /states:\s*\[([^\]]+)\]/.exec(query)?.[1] ?? "";
      const states = stateArgument.split(/,\s*/);

      const scoped = numbers
        .filter((number) => !stateArgument || states.includes(stateOf(number)))
        .sort((a, b) => b - a);

      const offset = Number(variables["after"] || 0);
      const page = scoped.slice(offset, offset + 30);
      const next = offset + page.length < scoped.length;

      const data =
        operation === list
          ? {
              pulls: {
                nodes: page.map(row),
                pageInfo: {
                  hasNextPage: paged || next,
                  endCursor: paged || next ? String(offset + page.length) : null,
                },
              },
            }
          : { pullRequest: numbers.includes(read(variables["number"])) ? row(read(variables["number"])) : null };

      return Response.json({
        data: {
          repository: { databaseId: 777, nameWithOwner: "Itsoltech/Canopy", ...data },
          rateLimit: { cost: 1, remaining: 4900, resetAt: new Date(Date.now() + 60_000).toISOString() },
        },
      });
    },
    (request) => {
      const url = new URL(request.url);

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
          updated_at: row(number).updatedAt,
        })),
        { headers: { etag } },
      );
    },
  );

  return {
    ...fixture,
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
  };
}

export async function prWorkspace(gw: ScriptedTestGateway, path: string, projectId = "", name = "PR project") {
  const project = projectId || (await gw.api.createProject({ name })).project!.id;

  const workspace = (await gw.api.createWorkspace({ projectId: project, workerId: gw.workerId, rootPath: path }))
    .workspace!.id;

  await gw.runtime.runPromise(
    Effect.flatMap(SqlClient.SqlClient, (sql) =>
      projectTransaction(
        sql,
        sql`UPDATE project_workspaces SET git_origin=${`github.com/${projectPrRepository}`} WHERE id=${workspace}`,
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
