import { expect, test } from "bun:test";
import { Code } from "@connectrpc/connect";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { prErrorCode } from "./support/github-project-prs.ts";
import { connectIssueMcp, linearMcp, linearRow } from "./support/owner-issues.ts";

test("the issue list reads the owner's connected account without an agent grant or a project", async () => {
  const gw = await startScriptedSqliteTestGateway();
  const fake = linearMcp([linearRow(1)]);

  try {
    const account = await connectIssueMcp(gw, fake);
    const hidden = crypto.randomUUID();
    const other = crypto.randomUUID();
    const otherProject = crypto.randomUUID();
    await gw.runtime.runPromise(
      Effect.flatMap(SqlClient.SqlClient, (sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`INSERT INTO users (id,email,display_name,role) VALUES (${other},'other-issue@example.test','Other owner','user')`;
            yield* sql`INSERT INTO projects(id,owner_user_id,name,slug,kind) VALUES (${otherProject},${other},'Private project','private-project','project')`;
            yield* sql`INSERT INTO connector_accounts (id,owner_user_id,connector_type,name,namespace,url,transport,auth_kind,status)
        VALUES (${hidden},${other},'linear','Private owner account','private',${fake.url},'http','headers','connected')`;
          }),
        ),
      ),
    );
    const before = (await gw.api.listConnectors({})).accounts.find((row) => row.id === account.id);
    expect(before).toMatchObject({ allProjects: false, projectIds: [], noProject: false });
    expect((await gw.api.getOverview({})).projects.filter((project) => project.kind === "project")).toEqual([]);

    const hiddenList = await gw.api.listIssues({ sourceId: hidden });
    expect(hiddenList.items).toEqual([]);
    expect(hiddenList.sources).toEqual([]);
    expect(await prErrorCode(gw.api.listIssues({ projectId: otherProject }))).toBe(Code.NotFound);
    expect(fake.calls).toEqual([]);

    const page = await gw.api.listIssues({});
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      key: "LIN-1",
      source: { sourceId: account.id, provider: "linear" },
      workspaces: [],
    });
    expect(page.sources.map((row) => [row.source?.sourceId, row.status?.state])).toEqual([[account.id, "ready"]]);
    expect((await gw.api.listConnectors({})).accounts.find((row) => row.id === account.id)).toMatchObject({
      allProjects: false,
      projectIds: [],
      noProject: false,
      revision: account.revision,
    });
    expect(
      (await gw.api.listConnectors({})).types
        .filter((type) => type.capabilities.includes("issues.list"))
        .map((type) => type.id),
    ).toEqual(["github", "linear", "atlassian"]);
  } finally {
    await gw.close();
    await fake.close();
  }
}, 30_000);
