import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@canopy/testing";
import type { Effect } from "effect";
import { SqlClient, type SqlError } from "effect/sql";
import { GatewayStore } from "@canopy/gateway/store";
import { poolActivity } from "../../apps/gateway/src/worker-pools/activity.ts";
import { recoverPoolWork } from "../../apps/gateway/src/worker-pools/recovery.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { startWorker } from "./support/transfer-worker.ts";
import { commit, git } from "./support/worktrees.ts";

const id = () => crypto.randomUUID();

type Query = <A>(query: (sql: SqlClient.SqlClient) => Effect.Effect<A, SqlError.SqlError>) => Promise<A>;

async function checkPendingWork(
  sql: Query,
  activity: () => ReturnType<typeof poolActivity>,
  worker: string,
  main: string,
  workspace: string,
) {
  const schedule = id();
  const target = JSON.stringify({ workspaceId: workspace });
  const future = "2099-12-13T10:00:00.000000Z";
  await sql(
    (s) => s`INSERT INTO schedules
    (id,kind,prompt,run_at,next_run_at,created_by_user_id,project_id,target,new_thread)
    SELECT ${schedule},'once','Review',${future},${future},owner_user_id,project_id,'new_thread',${target}
    FROM threads WHERE id=${main}`,
  );
  expect((await activity()).needsWake).toBe(false);
  await sql((s) => s`UPDATE schedules SET occurrence_at=created_at WHERE id=${schedule}`);
  expect((await activity()).needsWake).toBe(true);
  await sql((s) => s`DELETE FROM schedules WHERE id=${schedule}`);

  const command = id();
  await sql(
    (s) => s`INSERT INTO worker_commands (id,worker_id,kind,payload,expires_at)
    VALUES (${command},${worker},'unloadThread',x'',${future})`,
  );
  expect((await activity()).needsWake).toBe(true);
  await sql((s) => s`DELETE FROM worker_commands WHERE id=${command}`);

  await sql(
    (s) => s`INSERT INTO thread_items (thread_id,item_id,type,status,content,first_seq,last_seq)
    VALUES (${main},'terminal','background_task','in_progress','{}',1,1)`,
  );
  expect(await activity()).toMatchObject({ busy: true, needsWake: false });
  await sql((s) => s`DELETE FROM thread_items WHERE thread_id=${main} AND item_id='terminal'`);
}

test("a lease fences admission and returns a Codex session and Git changes to its original workspace", async () => {
  const dir = tempDir("canopy-pool-recovery-");
  const repo = join(dir, "original");
  const checkout = join(dir, "pool");
  git(dir, "init", "-q", "-b", "main", repo);
  commit(repo, ".gitignore", "ignored.txt\n");
  const approved = commit(repo, "file", "base");
  git(dir, "clone", "-q", "--no-local", "--depth=1", repo, checkout);
  git(checkout, "remote", "remove", "origin");
  const localHead = commit(repo, "local-only", "permanent worker");
  const gw = await startScriptedSqliteTestGateway();
  const workers: Awaited<ReturnType<typeof startWorker>>[] = [];

  try {
    const durable = await startWorker(gw, join(dir, "durable"), "Durable");
    workers.push(durable);
    const pool = await startWorker(gw, join(dir, "temporary"), "Pool");
    workers.push(pool);
    const owner = gw.userId;
    const project = (await gw.api.createProject({ name: "Pool test" })).project!.id;

    const original = (await gw.api.createWorkspace({ projectId: project, workerId: durable.workerId, rootPath: repo }))
      .workspace!.id;

    const worker = pool.workerId;
    const workspace = id();
    const lease = id();
    const main = id();
    const session = id();

    const sql: Query = (q) => gw.runtime.runPromise(SqlClient.SqlClient.use(q));

    const state = (value: string) => sql((s) => s`UPDATE worker_pool_leases SET state=${value} WHERE id=${lease}`);
    const thread = () => gw.runtime.runPromise(GatewayStore.use((s) => s.thread(main)));
    const activity = () => poolActivity(gw.core, worker);
    const recover = () => recoverPoolWork(gw.core, worker, original);

    await sql(
      (s) => s`INSERT INTO worker_pool_leases
      (id,owner_user_id,pool_id,template_hash,request_id,project_id,source_workspace_id,provider,profile_id,worker_id,state,created_ms,updated_ms,git_head)
      VALUES (${lease},${owner},'build','fixture',${id()},${project},${original},'codex','agent',${worker},'copying',1,1,${approved})`,
    );

    const bind = (path: string) =>
      sql(
        (s) => s`INSERT INTO project_workspaces(id,project_id,worker_id,root_path)
      VALUES(${workspace},${project},${worker},${path})`,
      );

    await sql(
      (
        s,
      ) => s`INSERT INTO workspace_copies(id,owner_user_id,project_id,worker_id,source_ref,file_count,byte_count,status,directory)
      VALUES(${lease},${owner},${project},${worker},${original},2,16,'committed',${checkout})`,
    );
    await expect(bind(repo)).rejects.toMatchObject({
      reason: { cause: { message: "This worker is reserved for its assigned project workspace." } },
    });
    await bind(checkout);
    await sql((s) => s`UPDATE workspace_copies SET status='completed',workspace_id=${workspace} WHERE id=${lease}`);
    await sql((s) => s`UPDATE worker_pool_leases SET workspace_id=${workspace},state='ready' WHERE id=${lease}`);

    // The permanent workspace can stay on its own branch. Only a persistent ref proves the approved tip.
    await state("recovering");
    git(repo, "update-ref", "refs/canopy/transfers/pending", approved);
    expect(await recover()).toBe(false);
    git(repo, "update-ref", "refs/remotes/origin/main", approved);
    expect(await recover()).toBe(true);
    expect(git(repo, "rev-parse", "HEAD")).toBe(localHead);
    await state("ready");

    const assign = (profile: string) =>
      sql(
        (s) => s`INSERT INTO threads
      (id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,provider_profile_id,provider_thread_id,worker_id,workspace_id,cwd,status)
      VALUES (${main},${main},${project},${owner},'main','worker','codex',${profile},${session},${worker},${workspace},${checkout},'idle')`,
      );

    await expect(assign("wrong")).rejects.toMatchObject({
      reason: { cause: { message: "Choose the assigned workspace and profile on a ready pool worker." } },
    });
    await assign("agent");
    const day = join(pool.data, "codex-home", "sessions", "2026", "12", "13");
    mkdirSync(day, { recursive: true });
    const rollout = `rollout-2026-12-13T10-00-00-${session}.jsonl`;
    writeFileSync(
      join(day, rollout),
      JSON.stringify({ type: "session_meta", payload: { id: session, cwd: checkout, model_provider: "openai" } }) +
        "\n",
    );

    const enqueue = () =>
      sql(
        (s) => s`INSERT INTO turns(id,thread_id,ordinal,trigger,author_user_id,input)
      VALUES(${id()},${main},1,'user',${owner},'{}')`,
      );

    await state("stopped");
    await checkPendingWork(sql, activity, worker, main, workspace);
    await enqueue();
    expect(await activity()).toMatchObject({ busy: true, needsWake: true, hasThreads: true });
    await sql((s) => s`UPDATE turns SET status='cancelled' WHERE thread_id=${main}`);
    await state("recovering");
    await expect(enqueue()).rejects.toMatchObject({
      reason: { cause: { message: "Wait for the pool worker to be ready." } },
    });
    expect(await activity()).toMatchObject({ busy: false, needsWake: false, hasThreads: true });

    const head = commit(checkout, "local.txt", "unpushed");
    writeFileSync(join(checkout, "file"), "staged");
    git(checkout, "add", "file");
    writeFileSync(join(checkout, "file"), "unstaged");
    writeFileSync(join(checkout, "new.txt"), "untracked");
    writeFileSync(join(checkout, "ignored.txt"), "requires manual review");
    expect(await recover()).toBe(false);
    expect((await thread()).worker_id).toBe(worker);
    rmSync(join(checkout, "ignored.txt"));
    git(checkout, "update-ref", "refs/notes/result", head);
    expect(await recover()).toBe(false);
    git(checkout, "update-ref", "-d", "refs/notes/result");

    expect(await recover()).toBe(true);
    const moved = await thread();
    expect(moved).toMatchObject({ worker_id: durable.workerId, workspace_id: original, provider_thread_id: session });
    expect(moved.worktree_id).toBeTruthy();

    const copy = [durable.home, join(durable.data, "codex-home")]
      .map((home) => join(home, "sessions", "2026", "12", "13", rollout))
      .find((file) => existsSync(file));

    expect(readFileSync(copy!, "utf8")).toBe(readFileSync(join(day, rollout), "utf8"));
    expect(git(moved.cwd!, "rev-parse", "HEAD")).toBe(head);
    expect(git(moved.cwd!, "show", ":file")).toBe("staged");
    expect(readFileSync(join(moved.cwd!, "file"), "utf8")).toBe("unstaged");
    expect(readFileSync(join(moved.cwd!, "new.txt"), "utf8")).toBe("untracked");
    expect(readFileSync(join(repo, "file"), "utf8")).toBe("base");
    expect(await recover()).toBe(false);
  } finally {
    for (const worker of workers) await worker.close();
    await gw.close();
  }
}, 60000);
