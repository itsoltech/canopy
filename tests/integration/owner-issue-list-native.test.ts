import { expect, test } from "bun:test";
import { str } from "@canopy/domain/json";
import { SqlClient } from "effect/sql";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { connectGitHub } from "./support/github-pr.ts";
import { projectPrRepository, prWorkspace } from "./support/github-project-prs.ts";
import { readFixture } from "./support/github-read.ts";
import { issueTime } from "./support/owner-issues.ts";

function row(repository: string, number: number) {
  return {
    number,
    title: `Issue ${number}`,
    state: "open",
    updated_at: issueTime,
    html_url: `https://github.com/${repository}/issues/${number}`,
  };
}

test("an exhausted REST search budget never blocks a subsequent core Issues read", async () => {
  const calls: string[] = [];

  const fixture = readFixture(undefined, (request) => {
    const { pathname } = new URL(request.url);

    if (pathname === "/search/issues") {
      calls.push("search");

      return Response.json(
        { items: [row(projectPrRepository, 1)], total_count: 1 },
        {
          headers: {
            "x-ratelimit-resource": "search",
            "x-ratelimit-remaining": "0",
            "x-ratelimit-limit": "30",
            "x-ratelimit-reset": String(Math.floor(fixture.options.now!() / 1000) + 60),
          },
        },
      );
    }

    if (pathname === `/repos/${projectPrRepository}/issues`) {
      calls.push("core");

      return Response.json([row(projectPrRepository, 2)]);
    }

    return undefined;
  });

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const account = await connectGitHub(gw, fixture);
    const search = await gw.api.listIssues({ sourceId: account, query: "Issue 1" });
    expect(search.items.map((issue) => issue.key)).toEqual([`${projectPrRepository}#1`]);

    const limited = await gw.api.listIssues({ sourceId: account, query: "new search" });
    expect(limited.sources[0]?.status?.state).toBe("rate_limited");

    const core = await gw.api.listIssues({ sourceId: account, state: "open" });
    expect(core.items.map((issue) => issue.key)).toEqual([`${projectPrRepository}#2`]);
    expect(calls).toEqual(["search", "core"]);
    fixture.advance(61_000);

    expect((await gw.api.listIssues({ sourceId: account, query: "new search" })).items).toHaveLength(1);
    expect(calls).toEqual(["search", "core", "search"]);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("workspace repos stay in the native cap and text search batches scope across the account", async () => {
  const names = [...Array.from({ length: 36 }, (_, i) => `aaa/repo-${String(i).padStart(2, "0")}`), "zzz/app"];

  const ids = new Map(names.map((name, i) => [name, i + 700]));
  const queries: string[] = [];
  const core: string[] = [];
  const identityBatches: string[][] = [];
  const identityRest: string[] = [];

  const fixture = readFixture(
    (query, variables) => {
      if (!query.includes("CanopyIssueRepositoryIdentities")) return;

      const scoped = Object.keys(variables).flatMap((key) => {
        const match = /^owner(\d+)$/.exec(key);

        if (!match) return [];
        const index = match[1];
        const name = `${str(variables[key])}/${str(variables[`name${index}`])}`;

        return [{ index, name }];
      });

      identityBatches.push(scoped.map(({ name }) => name));

      return Response.json({
        data: Object.fromEntries(
          scoped.map(({ index, name }) => [`r${index}`, { databaseId: ids.get(name), nameWithOwner: name }]),
        ),
      });
    },
    (request) => {
      const { pathname, searchParams } = new URL(request.url);

      if (/^\/user\/installations\/\d+\/repositories$/.test(pathname))
        return Response.json({
          total_count: names.length,
          repositories: names.map((name) => ({
            id: ids.get(name),
            full_name: name,
            private: true,
            permissions: { pull: true },
          })),
        });

      if (pathname === "/search/issues") {
        const query = searchParams.get("q") ?? "";
        queries.push(query);

        const items = query.includes("repo:zzz/app")
          ? [row("zzz/app", 41), row("other/foreign", 43)]
          : [row("zzz/app", 42)];

        return Response.json({ items, total_count: items.length });
      }

      const repo = /^\/repos\/([^/]+\/[^/]+)(\/issues)?$/.exec(pathname);

      if (!repo) return;
      const name = repo[1]!;

      if (repo[2]) {
        core.push(name);

        return Response.json(name === "zzz/app" ? [row(name, 40)] : []);
      }

      identityRest.push(name);

      return Response.json({ id: ids.get(name), full_name: name });
    },
  );

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const account = await connectGitHub(gw, fixture);
    const project = await prWorkspace(gw, "/repo/late-catalogue-entry");
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE project_workspaces SET git_origin='github.com/zzz/app' WHERE id=${project.workspaceId}`,
      ),
    );

    const first = await gw.api.listIssues({ sourceId: account });
    expect(first.items.map((issue) => issue.key)).toEqual(["zzz/app#40"]);
    expect(first.items[0]?.workspaces.map((match) => match.workspace?.workspaceId)).toEqual([project.workspaceId]);
    expect(first.sources[0]?.status?.state).toBe("partial");
    expect(new Set(core)).toEqual(new Set(["zzz/app", ...names.slice(0, 31)]));
    expect(identityBatches).toEqual([["zzz/app", ...names.slice(0, 31)]]);
    expect(identityRest).toEqual([]);

    const search = await gw.api.listIssues({ sourceId: account, query: "Selected work" });
    expect(search.items.map((issue) => issue.key)).toEqual(["zzz/app#41"]);
    expect(queries).toHaveLength(3);
    const scopes = queries.map((query) => query.match(/repo:[\w/.-]+/g) ?? []);
    expect(scopes[0]?.[0]).toBe("repo:zzz/app");
    expect(scopes.flat().map((part) => part.slice(5))).toEqual(["zzz/app", ...names.slice(0, 31)]);
    expect(scopes.every((parts) => parts.join(" ").length <= 256)).toBe(true);
    expect(queries.every((query) => query.includes('"Selected work" in:title,body'))).toBe(true);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("only the chosen native account is paired with the workspace", async () => {
  const fixture = readFixture(undefined, (request) =>
    new URL(request.url).pathname === `/repos/${projectPrRepository}/issues`
      ? Response.json([row(projectPrRepository, 1)])
      : undefined,
  );

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const first = await connectGitHub(gw, fixture, 101);
    const chosen = await connectGitHub(gw, fixture, 102);
    const placement = await prWorkspace(gw, "/repo/selected-native");
    await gw.api.setGitHubRepositoryAccount({ repositoryName: projectPrRepository, accountId: chosen });

    const page = await gw.api.listIssues({ projectId: placement.projectId, sourceId: first });
    expect(page.items.map(({ workspaces }) => workspaces)).toEqual([[]]);

    const selected = await gw.api.listIssues({ projectId: placement.projectId, sourceId: chosen });
    expect(selected.items[0]?.workspaces).toMatchObject([
      { sourceId: chosen, workspace: { workspaceId: placement.workspaceId } },
    ]);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);
