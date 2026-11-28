import { afterAll, beforeAll, expect, test, describe } from "bun:test";
import { dockerAvailable } from "../src/testing.ts";
import { id, mainThread, query, runMigrations, startSchemaDbThrough, stopSchemaDb, world } from "./support/schema.ts";

describe.skipIf(!dockerAvailable)("upgrade to per-turn provider bindings", () => {
  beforeAll(() => startSchemaDbThrough(235), 60_000);
  afterAll(stopSchemaDb);

  test("restores the source profile for turns admitted before a worker transfer and leaves the queue unbound", async () => {
    const w = await world();
    const thread = await mainThread(w);
    const oldWorkerWorkspace = id();
    const undocumented = await mainThread(w);
    await query("INSERT INTO project_workspaces(id,project_id,worker_id,root_path) VALUES($1,$2,$3,'/old')", [
      oldWorkerWorkspace,
      w.project,
      w.otherWorker,
    ]);
    await query("UPDATE threads SET provider_profile_id='current',provider_thread_id='session' WHERE id=$1", [thread]);
    await query(
      `INSERT INTO turns(id,thread_id,ordinal,trigger,author_user_id,input,status,started_at,first_seq,last_seq)
      VALUES ($1,$2,1,'user',$3,'{}','completed',now()-interval '3 days',1,3),
        ($4,$2,2,'user',$3,'{}','completed',now()-interval '1 day',4,6),($5,$2,3,'user',$3,'{}','queued',NULL,NULL,NULL)`,
      [id(), thread, w.user, id(), id()],
    );
    await query(
      `INSERT INTO turns(id,thread_id,ordinal,trigger,input,status,started_at,last_seq)
      VALUES($1,$2,1,'provider','{}','completed', now()-interval '3 days',2)`,
      [id(), undocumented],
    );
    await query(
      `INSERT INTO thread_transfers(owner_user_id,id,thread_id,family,source_worker_id,target_worker_id,
      source_workspace_id,target_workspace_id,source_cwd,state,sessions,created_at)
      VALUES($1,$2,$3,ARRAY[$3,$9]::uuid[],$4,$5,$6,$7,'/old','done',$8::jsonb,now()-interval '2 days')`,
      [
        w.user,
        id(),
        thread,
        w.otherWorker,
        w.worker,
        oldWorkerWorkspace,
        w.workspace,
        JSON.stringify([
          {
            threadId: thread,
            sourceProfileId: "previous",
            targetProfileId: "current",
            provider: "claude",
            providerThreadId: "session",
          },
        ]),
        undocumented,
      ],
    );
    await runMigrations();
    expect(
      await query("SELECT thread_turn_local_profile(u,$2) AS profile FROM turns u WHERE thread_id=$1 AND ordinal=1", [
        thread,
        w.worker,
      ]),
    ).toEqual([{ profile: "current" }]);
    expect(await query("SELECT provider,provider_profile_id FROM turns WHERE thread_id=$1", [undocumented])).toEqual([
      { provider: "claude", provider_profile_id: null },
    ]);
    expect(
      await query("SELECT provider,provider_profile_id FROM turns WHERE thread_id=$1 ORDER BY ordinal", [thread]),
    ).toEqual([
      { provider: "claude", provider_profile_id: "previous" },
      { provider: "claude", provider_profile_id: "current" },
      { provider: null, provider_profile_id: null },
    ]);
  });
});
