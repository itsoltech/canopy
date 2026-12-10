import { expect, test } from "bun:test";
import { dockerAvailable } from "../src/testing.ts";
import { id, query, runMigrations, startSchemaDbThrough, stopSchemaDb, world } from "./support/schema.ts";

test.skipIf(!dockerAvailable)(
  "upgrading queues the existing active project checkouts for role import exactly once",
  async () => {
    try {
      await startSchemaDbThrough(240);
      const { user, project, workspace, worker } = await world();
      const tree = id();

      await query(
        `INSERT INTO worktrees(id,owner_user_id,project_id,workspace_id,worker_id,repo_root,path,branch,removed_at)
         VALUES ($1,$2,$3,$4,$5,'/repo','/review','review',NULL), ($6,$2,$3,$4,$5,'/repo','/removed','removed',now())`,
        [tree, user, project, workspace, worker, id()],
      );
      await query(
        "INSERT INTO project_workspaces(id,project_id,worker_id,root_path,archived_at) VALUES($1,$2,$3,'/old',now())",
        [id(), project, worker],
      );
      await runMigrations();
      await query("INSERT INTO project_workspaces(id,project_id,worker_id,root_path) VALUES($1,$2,$3,'/new')", [
        id(),
        project,
        worker,
      ]);
      await runMigrations();

      expect(
        await query(
          "SELECT workspace_id,worktree_id,checkout FROM project_agent_role_legacy_sources ORDER BY checkout",
        ),
      ).toEqual([
        { workspace_id: workspace, worktree_id: null, checkout: "/repo" },
        { workspace_id: workspace, worktree_id: tree, checkout: "/review" },
      ]);
    } finally {
      await stopSchemaDb();
    }
  },
  60_000,
);
