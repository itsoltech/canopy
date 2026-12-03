import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { CommandResultSchema } from "@canopy/contracts";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { join } from "node:path";
import { checkoutReserved } from "../../apps/gateway/src/store/checkout-commands.ts";
import { Journal } from "@canopy/worker/journal";
import { tempDir } from "@canopy/testing";
import { coreState } from "../../apps/gateway/src/core/core-context.ts";
import { coreWorkerQuery } from "../../apps/gateway/src/core/core-mentions.ts";
import { eventually, failure } from "./support/gateway.ts";
import { git, sqliteWorktreeFixture } from "./support/worktrees.ts";

test("SQLite looks up checkout reservations in the live worker command index during queue admission", async () => {
  const file = join(tempDir("canopy-checkout-plan-"), "gateway.sqlite");
  await bootstrapSqlite({ sqlitePath: file });

  const plan = await Effect.runPromise(
    SqlClient.SqlClient.use(
      (sql) =>
        sql<{ detail: string }>`EXPLAIN QUERY PLAN SELECT t.id FROM threads t WHERE t.id=${Bun.randomUUIDv7()}
        AND NOT ${checkoutReserved(sql, sql`t.worker_id`, sql`t.cwd`)}`,
    ).pipe(Effect.provide(sqliteLayer(file, { existing: true }))),
  );

  expect(plan.map((row) => row.detail).join("\n")).toMatch(
    /SEARCH c USING INDEX worker_commands_(live_expiry|redelivery_expiry) \(worker_id=\?\)/,
  );
});

test("a held Git reply fences its checkout while SQLite accepts a write and a preview on the same link", async () => {
  const f = await sqliteWorktreeFixture(tempDir("canopy-checkout-reservation-"), {
    capabilities: ["git_branch_switch_v1"],
  });

  const held = Promise.withResolvers<void>();
  const replied = Promise.withResolvers<void>();
  const host = f.host.handleCommand.bind(f.host);

  try {
    const thread = await f.tree();
    git(thread.cwd, "branch", "topic");
    const connection = f.gw.core.link.connections.get(f.workerId)!;
    const actions = f.gw.core[coreState].actions;
    const query = { case: "listGitRefs" as const, value: { repoPath: thread.cwd } };
    expect(await failure(actions.transaction(() => connection.sendCommand(query)))).toContain(
      "inside actions.transaction",
    );
    expect(await failure(actions.transaction(() => coreWorkerQuery(f.gw.core, f.workerId, query, 1000)))).toContain(
      "inside actions.transaction",
    );

    f.host.handleCommand = async (command) => {
      const result = await host(command);

      if (command.kind.case === "switchThreadBranch" && result?.ok) {
        held.resolve();
        await replied.promise;
      }

      return result;
    };

    const request = { threadId: thread.id, branch: "topic" };
    const switchBranch = f.gw.api.switchThreadBranch(request);

    const timeout = setTimeout(() => {
      f.disconnect();
      replied.resolve();
    }, 12_000);

    try {
      await Promise.race([
        held.promise,
        switchBranch.then(() => {
          throw new Error("Missing Git command");
        }),
      ]);
      const data = Buffer.from("checkout in progress");
      const sha256 = new Bun.CryptoHasher("sha256").update(data).digest("hex");
      f.send({ case: "blobChunk", value: { threadId: thread.id, sha256, mimeType: "text/plain", data, last: true } });
      const project = await f.gw.api.createProject({ name: "Another project" });
      expect(project.project?.id).toBeTruthy();

      const stored = await eventually(
        () =>
          f.sql(
            (sql) => sql<{ data: Uint8Array }>`SELECT data FROM worker_preview_uploads WHERE worker_id=${f.workerId}
          AND thread_scope=${thread.id} AND sha256=${sha256}`,
          ),
        (rows) => rows.length > 0,
      );

      expect(stored).toHaveLength(1);
      expect(Buffer.from(stored[0]!.data)).toEqual(data);
      expect(await failure(f.gw.api.switchThreadBranch(request))).toContain("Git operation is in progress");

      const queued = await f.gw.api.sendMessage({
        threadId: thread.id,
        clientRequestId: "during-checkout",
        text: "Read this branch",
      });

      expect(queued.turn?.id).toBeTruthy();
      expect(
        await f.sql((sql) => sql`SELECT id FROM worker_commands WHERE turn_id=${queued.turn!.id} AND kind='startTurn'`),
      ).toHaveLength(0);
    } finally {
      clearTimeout(timeout);
      replied.resolve();
      await switchBranch.catch(() => {});
    }

    expect((await switchBranch).thread?.worktree?.branch).toBe("topic");

    const started = await eventually(
      () =>
        f.sql(
          (sql) =>
            sql<{
              note: string;
            }>`SELECT input->>'branchNote' AS note FROM turns WHERE thread_id=${thread.id} AND client_request_id='during-checkout'`,
        ),
      (rows) => Boolean(rows[0]?.note),
    );

    expect(started[0]?.note).toContain("topic");
    await f.settled(thread);
  } finally {
    f.host.handleCommand = host;
    replied.resolve();
    await f.close();
  }
}, 45_000);

test.each(["journal", "read HEAD", "HEAD unavailable"] as const)(
  "reconnect settles a lost branch switch reply without running Git twice (%s)",
  async (recovery) => {
    const f = await sqliteWorktreeFixture(tempDir("canopy-checkout-reconcile-"), {
      capabilities: ["git_branch_switch_v1"],
    });

    const handle = f.host.handleCommand.bind(f.host);

    try {
      const thread = await f.tree();
      git(thread.cwd, "branch", "recovered");
      let commandId = "";
      let replayed = false;
      let headRefused = false;
      f.host.handleCommand = async (command) => {
        if (
          replayed &&
          recovery === "HEAD unavailable" &&
          command.kind.case === "listGitRefs" &&
          command.kind.value.freshWorktrees
        ) {
          headRefused = true;

          return create(CommandResultSchema, { commandId: command.commandId, errorCode: "GIT_UNAVAILABLE" });
        }

        if (command.kind.case !== "switchThreadBranch") return handle(command);

        if (commandId) {
          expect(command.commandId).toBe(commandId);
          expect(command.kind.value.expiresAtMs).toBe(1n);
          replayed = true;

          return handle(command);
        }

        commandId = command.commandId;
        const result = await handle(command);
        expect(result?.ok).toBe(true);
        f.disconnect();

        return undefined;
      };

      expect(await failure(f.gw.api.switchThreadBranch({ threadId: thread.id, branch: "recovered" }))).toContain(
        "disconnected",
      );
      expect(git(thread.cwd, "branch", "--show-current")).toBe("recovered");

      // Make the persisted delivery deadline eligible without waiting for the real Git budget.
      const reserved = await f.sql(
        (sql) => sql`UPDATE worker_commands SET expires_at=created_at
      WHERE id=${commandId} AND status='delivered' RETURNING id`,
      );

      expect(reserved).toHaveLength(1);

      if (recovery !== "journal") await f.runtime.runPromise(Journal.use((journal) => journal.purgeCommands(-1)));
      await f.connect();

      const pending = await eventually(
        () => f.sql((sql) => sql`SELECT id FROM worker_commands WHERE id=${commandId} AND status='delivered'`),
        (rows) => rows.length === 0,
      );

      expect(pending).toHaveLength(0);
      expect(replayed).toBe(true);
      expect(headRefused).toBe(recovery === "HEAD unavailable");

      if (!headRefused)
        expect((await f.gw.api.getThread({ threadId: thread.id })).thread?.worktree?.branch).toBe("recovered");
      expect(
        await f.sql(
          (sql) => sql`SELECT id FROM threads WHERE id=${thread.id} AND settings->>'branchNote' LIKE '%recovered%'`,
        ),
      ).toHaveLength(recovery === "journal" ? 1 : 0);

      if (headRefused) {
        expect(
          await f.sql((sql) => sql`SELECT status, client_request_id FROM worker_commands WHERE id=${commandId}`),
        ).toEqual([{ status: "failed", client_request_id: null }]);
        f.host.handleCommand = handle;
        const next = await f.gw.api.switchThreadBranch({ threadId: thread.id, branch: thread.worktree!.branch });
        expect(next.thread?.worktree?.branch).toBe(thread.worktree!.branch);
      }
    } finally {
      f.host.handleCommand = handle;
      await f.close();
    }
  },
  45_000,
);
