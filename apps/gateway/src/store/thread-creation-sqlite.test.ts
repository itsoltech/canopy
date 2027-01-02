import { join } from "node:path";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { CommandResultSchema, Provider, ui } from "@canopy/contracts";
import { tempDir } from "@canopy/testing";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { upgradeSqliteSchema } from "../../../../packages/db/src/sqlite-schema/upgrade.ts";
import { createSqliteSchema, createSqliteSchemaV35 } from "../../../../packages/db/src/sqlite-schema/index.ts";
import { removedBranchCandidates, reserveRemovedBranch, finishRemovedBranch } from "./removed-branch-cleanup.ts";
import { lockThreadWorktreeSource, switchThreadWorktree } from "./thread-worktree-switch.ts";
import { GatewayStore } from "./store.ts";
import { busScheduleStore } from "./bus-schedules.ts";
import { agentPoolOrigin } from "./agent-task-pool.ts";
import { storeHooksLayer } from "../store-hooks.ts";

const directory = tempDir("canopy-thread-admission-");

function setup(name: string, createSchema = createSqliteSchema) {
  const file = join(directory, name);

  const owner = Bun.randomUUIDv7(),
    other = Bun.randomUUIDv7(),
    project = Bun.randomUUIDv7(),
    workspace = Bun.randomUUIDv7(),
    worker = Bun.randomUUIDv7();

  {
    using db = new Database(file, { create: true });
    createSchema(db);
    const user = db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,?,'User','user')");
    user.run(owner, owner);
    user.run(other, other);
    db.query("INSERT INTO workers(id,name,credential_hash,capabilities) VALUES(?,'Worker',?,?)").run(
      worker,
      worker,
      JSON.stringify({ threadProviderSwitch: true }),
    );
    db.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES(?,?,'Project','p')").run(project, owner);
    db.query("INSERT INTO project_workspaces(id,project_id,worker_id,root_path) VALUES(?,?,?,'/repo')").run(
      workspace,
      project,
      worker,
    );

    if (createSchema !== createSqliteSchema) upgradeSqliteSchema(db);
  }

  const layer = GatewayStore.layer(Buffer.alloc(32)).pipe(
    Layer.provide(storeHooksLayer),
    Layer.provideMerge(sqliteLayer(file, { existing: true })),
  );

  return { owner, other, project, workspace, worker, layer };
}

test("project and workspace UUIDs round-trip canonically and preserve owner and request-key boundaries", async () => {
  const { owner, other, worker, project, workspace, layer } = setup("uuid.sqlite");
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* GatewayStore;
      const sql = yield* SqlClient.SqlClient;
      const input = "fBbC88d8-6EE4-4a46-8246-44763eaE026D";
      const canonical = input.toLowerCase();
      expect((yield* store.createProject(owner.toUpperCase(), "Mixed case", input)).id).toBe(canonical);
      // SQLite can report either the owner/id index or the primary key for the same owner.
      const duplicate = yield* Effect.flip(store.createProject(owner, "Duplicate", canonical));
      expect(duplicate).toHaveProperty(
        "reason.cause.message",
        expect.stringMatching(/^UNIQUE constraint failed: (?:projects\.owner_user_id, )?projects\.id$/),
      );
      const crossOwner = yield* Effect.flip(store.createProject(other, "Other project", canonical));
      expect(crossOwner).toHaveProperty("reason.cause.code", "SQLITE_CONSTRAINT_PRIMARYKEY");
      expect(yield* store.setProjectColor(owner.toUpperCase(), input, "#123")).toBe(canonical);
      expect(yield* store.setProjectImage(owner, input, "")).toBe(canonical);
      expect((yield* Effect.flip(store.setProjectColor(other, input, "#456"))).message).toContain("project not found");
      expect(yield* sql`SELECT id,color,image_base64 FROM projects WHERE id=${input}`.values).toEqual([
        [canonical, "#112233", ""],
      ]);

      const created = yield* store.createWorkspace({
        projectId: input,
        workerId: worker.toUpperCase(),
        rootPath: "/extra",
        label: "Mixed",
      });

      expect([created.projectId, created.workerId]).toEqual([canonical, worker]);
      expect(
        (yield* store.updateWorkspace(owner, { workspaceId: created.id.toUpperCase(), rootPath: "/extra" })).id,
      ).toBe(created.id);
      expect((yield* Effect.flip(store.removeWorkspace(other, created.id.toUpperCase()))).message).toContain(
        "workspace",
      );
      expect((yield* store.removeWorkspace(owner, created.id.toUpperCase())).id).toBe(created.id);

      const draft = (clientRequestId: string) =>
        create(ui.CreateThreadRequestSchema, {
          projectId: project.toUpperCase(),
          workspaceId: workspace.toUpperCase(),
          provider: Provider.CODEX,
          clientRequestId,
        });

      const first = yield* store.createThread(owner, draft(input));
      const second = yield* store.createThread(owner, draft(canonical));
      expect(first.id).not.toBe(second.id);
      expect((yield* store.createThread(owner, draft(input))).id).toBe(first.id);
    }).pipe(Effect.provide(layer)),
  );
});

test("MCP origin is fixed at creation, including worktree reservations, and is not inherited", async () => {
  const { owner, project, workspace, layer } = setup("mcp-origin.sqlite");
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* GatewayStore;
      const sql = yield* SqlClient.SqlClient;

      const request = create(ui.CreateThreadRequestSchema, {
        projectId: project,
        workspaceId: workspace,
        provider: Provider.CODEX,
        clientRequestId: "ordinary",
      });

      const viaMcp = (input: ui.CreateThreadRequest, fingerprint?: string) =>
        store.createThread(
          owner,
          input,
          undefined,
          undefined,
          undefined,
          fingerprint,
          undefined,
          undefined,
          undefined,
          {
            createdByMcp: true,
          },
        );

      const ordinary = yield* store.createThread(owner, request);
      expect((yield* viaMcp(request)).id).toBe(ordinary.id);

      const mcpRequest = { ...request, clientRequestId: "mcp" };
      const mcp = yield* viaMcp(mcpRequest);
      expect((yield* store.createThread(owner, mcpRequest)).id).toBe(mcp.id);
      yield* store.createThread(owner, { ...request, clientRequestId: "side", parentThreadId: mcp.id });
      yield* viaMcp(
        { ...request, clientRequestId: "worktree", workspaceMode: ui.WorkspaceMode.NEW_WORKTREE },
        "preparing",
      );

      expect(
        yield* sql`SELECT creation_request_id,created_by_mcp,preparation_fingerprint
        FROM threads ORDER BY creation_request_id`.values,
      ).toEqual([
        ["mcp", 1, null],
        ["ordinary", 0, null],
        ["side", 0, null],
        ["worktree", 1, "preparing"],
      ]);
    }).pipe(Effect.provide(layer)),
  );
});

test("SQLite pins the fork point and restores rewound messages through the durable outbox", async () => {
  const { owner, other, project, workspace, layer } = setup("fork.sqlite");
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* GatewayStore;
      const sql = yield* SqlClient.SqlClient;

      const request = create(ui.CreateThreadRequestSchema, {
        projectId: project,
        workspaceId: workspace,
        provider: Provider.CODEX,
        clientRequestId: "once",
        initialMessage: "First",
      });

      const source = yield* store.createThread(owner, request);
      expect((yield* store.createThread(owner, request)).id).toBe(source.id);
      expect(source.sidebar_order_key).toBe("a0");
      yield* sql`UPDATE threads SET provider_thread_id='original',status='idle',last_seq=9007199254740995 WHERE id=${source.id}`;

      const [turn] = yield* sql<{
        id: string;
      }>`UPDATE turns SET status='completed',started_at='2026-02-01T12:00:00.000123Z',first_seq=1,last_seq=2,provider_turn_ref='turn-1' WHERE thread_id=${source.id} RETURNING id`;

      const fork = yield* store.createThread(
        owner,
        create(ui.CreateThreadRequestSchema, {
          ...request,
          clientRequestId: "fork",
          initialMessage: "",
          forkThreadId: source.id.toUpperCase(),
          forkAtTurnId: turn!.id.toUpperCase(),
        }),
      );

      expect([fork.fork_after_turn_id, fork.fork_source_thread_id]).toEqual([turn!.id, source.id]);

      const edit = create(ui.ThreadRewindRequestSchema, {
        threadId: source.id,
        turnId: turn!.id.toUpperCase(),
        clientRequestId: "rewind",
      });

      expect((yield* Effect.flip(store.beginRewind(other, edit))).message).toContain("thread not found");
      const { operation, command } = yield* store.beginRewind(owner, edit);
      expect(command?.kind.case).toBe("rewindThread");
      expect((yield* store.beginRewind(owner, edit)).operation.id).toBe(operation.id);
      yield* store.completeRewind(
        command!.commandId,
        create(CommandResultSchema, {
          ok: true,
          rewind: { providerThreadId: "replacement", providerBindingId: command!.commandId },
        }),
      );
      expect(yield* sql`SELECT rewind_id FROM turns WHERE id=${turn!.id}`.values).toEqual([[operation.id]]);
      const undo = yield* store.beginRestoreRewind(owner, source.id, operation.id);
      yield* store.completeRewind(
        undo.command!.commandId,
        create(CommandResultSchema, {
          ok: true,
          rewind: { providerThreadId: "original", providerBindingId: undo.command!.commandId },
        }),
      );
      expect(yield* sql`SELECT rewind_id FROM turns WHERE id=${turn!.id}`.values).toEqual([[null]]);
      expect(
        yield* sql`SELECT provider_thread_id,rewind_pending_id,CAST(last_seq AS TEXT) FROM threads WHERE id=${source.id}`
          .values,
      ).toEqual([["original", null, "9007199254740997"]]);
    }).pipe(Effect.provide(layer)),
  );
});

test("worktree removal and sidebar moves respect thread ownership after a lifecycle change", async () => {
  const { owner, other, project, worker, workspace, layer } = setup("lifecycle.sqlite");
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* GatewayStore;
      const sql = yield* SqlClient.SqlClient;

      const tree = yield* store.insertWorktree({
        id: Bun.randomUUIDv7(),
        owner_user_id: owner,
        project_id: project,
        workspace_id: workspace,
        worker_id: worker,
        repo_root: "/repo",
        path: "/repo/topic",
        branch: "topic",
        base_ref: "main",
        base_commit: "",
      });

      const request = create(ui.CreateThreadRequestSchema, {
        projectId: project,
        workspaceId: workspace,
        provider: Provider.CODEX,
        clientRequestId: "once",
        workspaceMode: ui.WorkspaceMode.EXISTING_WORKTREE,
        worktreeId: tree.id,
      });

      const first = yield* store.createThread(owner, request);

      const second = yield* store.createThread(
        owner,
        create(ui.CreateThreadRequestSchema, { ...request, clientRequestId: "again" }),
      );

      yield* store.reorderThread(
        owner,
        create(ui.ReorderThreadRequestSchema, {
          threadId: first.id.toUpperCase(),
          beforeThreadId: second.id.toUpperCase(),
        }),
      );
      expect(yield* sql`SELECT id FROM threads ORDER BY sidebar_order_key`.values).toEqual([[first.id], [second.id]]);
      expect((yield* Effect.flip(store.deleteThread(other, first.id.toUpperCase()))).message).toContain(
        "thread not found",
      );
      yield* sql`UPDATE threads SET status='idle',provider_thread_id=id`;
      const head = yield* store.saveGitHead(worker, [first.id], { branch: "main", detachedCommit: "" });
      expect([...head].sort()).toEqual([first.id, second.id].sort());
      yield* store.setThreadArchived(owner, first.id.toUpperCase(), true);
      yield* store.setThreadArchived(owner, second.id, true);
      const [available] = yield* store.worktreeInventory(owner, project, worker, tree.id);
      expect([available?.all_archived, available?.archive_grace_period, available?.busy]).toEqual([true, true, false]);
      const hidden = yield* store.deleteThread(owner, first.id.toUpperCase());
      expect(hidden.ids).toEqual([first.id]);
      expect((yield* Effect.flip(store.restoreThread(owner, first.id.toUpperCase()))).message).toContain(
        "permanently deleted",
      );
      expect((yield* Effect.flip(store.worktreeInventory(other, project, worker, tree.id))).message).toContain(
        "worktree not found",
      );
      const token = Bun.randomUUIDv7();

      const removed = yield* store.reserveWorktreeRemoval(owner, available!, {
        commandId: token,
        kind: { case: "removeWorktree", value: { target: { branch: "main" }, trackBranchForCleanup: true } },
      });

      expect(removed.removal_token).toBe(token);
      yield* store.finishWorktreeRemoval(owner, tree.id, token, false, true);
      expect(yield* removedBranchCandidates(owner, project, worker)).toEqual([]);
      yield* sql`UPDATE threads SET archived_at='2000-01-01T00:00:00.000000Z' WHERE worktree_id=${tree.id}`;
      const [candidate] = yield* removedBranchCandidates(owner, project, worker);
      expect(candidate?.id).toBe(tree.id);
      const attempt = Bun.randomUUIDv7();
      expect(yield* reserveRemovedBranch(candidate!, attempt)).toHaveLength(1);
      expect(yield* reserveRemovedBranch(candidate!, Bun.randomUUIDv7())).toEqual([]);
      yield* finishRemovedBranch(
        candidate!,
        attempt,
        create(CommandResultSchema, { ok: true, worktreeBranchDeleted: true }),
      );
      expect(yield* removedBranchCandidates(owner, project, worker)).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );
});

test("upgrading v35 keeps project placement private and requires a prepared switch during the owner's turn", async () => {
  const { owner, other, project, worker, workspace, layer } = setup("project-switch.sqlite", createSqliteSchemaV35);

  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* GatewayStore;
      const sql = yield* SqlClient.SqlClient;

      const thread = yield* store.createThread(
        owner,
        create(ui.CreateThreadRequestSchema, {
          projectId: project,
          workspaceId: workspace,
          provider: Provider.CODEX,
          initialMessage: "Change projects",
        }),
        undefined,
        undefined,
        undefined,
        undefined,
        true,
      );

      yield* sql`UPDATE threads SET provider_thread_id='session',status='running' WHERE id=${thread.id}`;

      const [turn] = yield* sql<{ id: string }>`UPDATE turns SET started_at=queued_at,status='running',first_seq=1
        WHERE thread_id=${thread.id} RETURNING id`;

      const source = {
        owner,
        workerId: worker,
        threadId: thread.id,
        turnId: turn!.id,
        expectedCwd: "/repo",
        expectedWorktreeId: null,
      };

      const makeTarget = (user: string, name: string) =>
        Effect.gen(function* () {
          const target = yield* store.createProject(user, name, Bun.randomUUIDv7());

          return yield* store.createWorkspace({
            projectId: target.id,
            workerId: worker,
            rootPath: "/" + name,
            label: name,
          });
        });

      const foreign = yield* makeTarget(other, "Foreign");
      const own = yield* makeTarget(owner, "Own");

      expect(
        (yield* Effect.flip(lockThreadWorktreeSource({ ...source, projectWorkspaceId: foreign.id }))).message,
      ).toContain("on this worker");
      const input = { ...source, projectWorkspaceId: own.id };

      expect((yield* lockThreadWorktreeSource(input)).id).toBe(thread.id);

      // The transaction's worktree privilege alone cannot change projects without a matching durable call.
      const refused = yield* Effect.flip(
        switchThreadWorktree({
          ...input,
          destinationProjectId: own.projectId,
          expectedWorkspaceRoot: "/Own",
          expectedDestinationCwd: "/Own",
          destinationWorktreeId: null,
        }),
      );

      expect(refused).toHaveProperty("reason.cause.message", "thread placement and lineage are immutable");
      expect((yield* store.thread(thread.id)).project_id).toBe(project);
      expect(yield* sql`SELECT worktree_switch_source_cwd FROM turns WHERE id=${turn!.id}`.values).toEqual([[null]]);
    }).pipe(Effect.provide(layer)),
  );
});

test("worktree switches recheck the running turn, workspace root and prior checkout inside the reservation", async () => {
  const { owner, project, worker, workspace, layer } = setup("switch.sqlite");
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* GatewayStore;
      const sql = yield* SqlClient.SqlClient;

      const tree = yield* store.insertWorktree({
        id: Bun.randomUUIDv7(),
        owner_user_id: owner,
        project_id: project,
        workspace_id: workspace,
        worker_id: worker,
        repo_root: "/repo",
        path: "/repo/work",
        branch: "feature",
        base_ref: "main",
        base_commit: "",
      });

      const thread = yield* store.createThread(
        owner,
        create(ui.CreateThreadRequestSchema, {
          projectId: project,
          workspaceId: workspace,
          provider: Provider.CODEX,
          initialMessage: "Switch",
        }),
      );

      yield* sql`UPDATE threads SET provider_thread_id='session',status='running' WHERE id=${thread.id}`;

      const [turn] = yield* sql<{
        id: string;
      }>`UPDATE turns SET started_at='2026-03-01T10:00:00.000000Z',status='running',first_seq=1 WHERE thread_id=${thread.id} RETURNING id`;

      const input = {
        owner,
        workerId: worker.toUpperCase(),
        threadId: thread.id.toUpperCase(),
        turnId: turn!.id.toUpperCase(),
        expectedCwd: "/repo",
        expectedWorktreeId: null,
        destinationWorktreeId: tree.id,
        expectedWorkspaceRoot: "/repo",
      };

      expect(
        (yield* Effect.flip(switchThreadWorktree({ ...input, expectedWorkspaceRoot: "/stale" }))).message,
      ).toContain("unavailable");
      expect(yield* switchThreadWorktree(input)).toMatchObject({
        worktreeId: tree.id,
        branch: "feature",
        cwd: "/repo/work",
      });
      expect((yield* Effect.flip(switchThreadWorktree(input))).message).toContain(
        "has ended or its working directory changed",
      );
      expect(yield* sql`SELECT worktree_switch_source_cwd FROM turns WHERE id=${turn!.id}`.values).toEqual([["/repo"]]);
      expect(
        yield* sql`SELECT count(*) FROM github_detection_jobs WHERE thread_id=${thread.id} AND owner_user_id=${owner}`
          .values,
      ).toEqual([[1]]);
    }).pipe(Effect.provide(layer)),
  );
});

test("pool delegation requires direct owner input and loses its authority when a self-schedule is edited", async () => {
  const { owner, project, worker, workspace, layer } = setup("scheduled-pool.sqlite");
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* GatewayStore;
      const sql = yield* SqlClient.SqlClient;

      yield* sql`UPDATE workers SET owner_user_id=${owner} WHERE id=${worker}`;

      const caller = yield* store.createThread(
        owner,
        create(ui.CreateThreadRequestSchema, {
          projectId: project,
          workspaceId: workspace,
          provider: Provider.CODEX,
        }),
      );

      const direct = Bun.randomUUIDv7();
      const run = Bun.randomUUIDv7();
      const call = Bun.randomUUIDv7();
      const at = "2026-03-01T10:00:00.000000Z";

      yield* sql`INSERT INTO turns (id, thread_id, ordinal, trigger, author_user_id, input, status, started_at, first_seq)
      VALUES (${direct}, ${caller.id}, 1, 'user', ${owner}, '{}', 'running', ${at}, 1)`;
      expect(yield* agentPoolOrigin(caller, direct)).toBe(false);
      yield* sql`UPDATE turns SET input='{"humanAuthored":true}' WHERE id=${direct}`;
      expect(yield* agentPoolOrigin(caller, direct)).toBe(true);
      const when = new Date(at);
      const prompt = "Check the build";
      yield* busScheduleStore(sql).createSchedule({
        source: { threadId: caller.id, turnId: direct, callId: call, itemId: "test" },
        tool: "schedule_wakeup",
        args: { prompt, at: when.toISOString() },
        schedule: { threadId: caller.id, kind: "once", prompt, runAt: when, nextRunAt: when, hops: 1, timezone: "UTC" },
      });
      const [scheduled] = yield* sql<{ id: string }>`SELECT id FROM schedules WHERE created_by_call_id=${call}`;
      const schedule = scheduled!.id;
      yield* sql`UPDATE turns SET status='completed',last_seq=2 WHERE id=${direct}`;
      yield* sql`INSERT INTO turns (id,thread_id,ordinal,trigger,schedule_id,hops,input,status,started_at,first_seq)
      VALUES(${run},${caller.id},2,'schedule',${schedule},1,'{}','running',${at},3)`;
      expect(yield* agentPoolOrigin(caller, direct)).toBe(false);
      expect(yield* agentPoolOrigin(caller, run)).toBe(true);
      yield* sql`UPDATE turns SET permission_mode='READ_ONLY' WHERE id=${direct}`;
      expect(yield* agentPoolOrigin(caller, run)).toBe(false);
      yield* sql`UPDATE turns SET permission_mode='ASK' WHERE id=${direct}`;
      expect(yield* agentPoolOrigin(caller, run)).toBe(true);
      yield* sql`UPDATE schedules SET last_edited_by_user_id=${owner},last_edited_at=${at} WHERE id=${schedule}`;
      expect(yield* agentPoolOrigin(caller, run)).toBe(false);
    }).pipe(Effect.provide(layer)),
  );
});

test("a stopped Claude message with no previous reference stays visible until its bounded rewind succeeds", async () => {
  const { owner, project, workspace, layer } = setup("stop-edit.sqlite");
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* GatewayStore;
      const sql = yield* SqlClient.SqlClient;

      const { id: threadId } = yield* store.createThread(
        owner,
        create(ui.CreateThreadRequestSchema, {
          projectId: project,
          workspaceId: workspace,
          provider: Provider.CLAUDE,
          initialMessage: "First",
        }),
      );

      yield* sql`UPDATE threads SET provider_thread_id='original',status='idle',last_seq=4 WHERE id=${threadId}`;
      yield* sql`UPDATE turns SET status='completed',started_at=queued_at,first_seq=1,last_seq=2 WHERE thread_id=${threadId}`;

      const send = (text: string) =>
        store.enqueueTurn({
          threadId,
          text,
          userId: owner,
          clientRequestId: text,
          input: { text, message: text, humanAuthored: true },
        });

      const { id: turnId } = yield* send("Add a photo");
      yield* sql`UPDATE turns SET status='interrupted',interrupt_source='user',started_at=queued_at,completed_at=queued_at,first_seq=3,last_seq=4 WHERE id=${turnId}`;
      const request = create(ui.ThreadRewindRequestSchema, { threadId, turnId, clientRequestId: "edit" });
      expect((yield* Effect.flip(store.beginRewind(owner, request))).message).toContain("Update");
      const preview = yield* store.prepareRewind(owner, threadId, turnId, true);
      expect(preview.filesUnavailable).toBe("Files stay as they are.");
      expect(
        (yield* Effect.flip(
          store.beginRewind(owner, create(ui.ThreadRewindRequestSchema, { ...request, restoreFiles: true }), true),
        )).message,
      ).toContain("conversation only");
      const { operation, command } = yield* store.beginRewind(owner, request, true);
      expect(command?.kind).toMatchObject({
        case: "rewindThread",
        value: {
          empty: false,
          afterProviderTurnRef: "",
          beforeProviderTurnRef: turnId,
          sourceProviderThreadId: "original",
          cancelledTurnIds: [turnId],
          restoreFiles: false,
        },
      });
      expect(yield* sql`SELECT rewind_id FROM turns WHERE id=${turnId}`.values).toEqual([[null]]);
      expect(yield* Effect.flip(send("Concurrent"))).toHaveProperty("message", expect.stringContaining("rewinding"));
      yield* store.completeRewind(
        command!.commandId,
        create(CommandResultSchema, {
          ok: true,
          rewind: {
            providerThreadId: "prefix",
            providerBindingId: command!.commandId,
          },
        }),
      );
      const saved = yield* store.rewindOperation(owner, threadId, operation.id);
      expect(saved.draft).toMatchObject({ messageText: "Add a photo" });
      expect(yield* sql`SELECT rewind_id FROM turns WHERE thread_id=${threadId} ORDER BY ordinal`.values).toEqual([
        [null],
        [operation.id],
      ]);
      expect((yield* store.thread(threadId)).provider_thread_id).toBe("prefix");
      const undo = yield* store.beginRestoreRewind(owner, threadId, operation.id);
      yield* store.completeRewind(
        undo.command!.commandId,
        create(CommandResultSchema, {
          ok: true,
          rewind: {
            providerThreadId: "original",
            providerBindingId: undo.command!.commandId,
          },
        }),
      );
      yield* store.prepareRewind(owner, threadId, turnId, true);
      yield* send("Next");
      expect(
        (yield* Effect.flip(
          store.beginRewind(
            owner,
            create(ui.ThreadRewindRequestSchema, { ...request, clientRequestId: "stale", stopRunning: true }),
            true,
          ),
        )).message,
      ).toContain("Choose an earlier message");
    }).pipe(Effect.provide(layer)),
  );
});
