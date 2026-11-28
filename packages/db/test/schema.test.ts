import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dockerAvailable } from "../src/testing.ts";
import { expectedSchemaMigrations } from "./support/migration-history.ts";
import {
  completedTurn,
  failure,
  id,
  insertSide,
  mainThread,
  query,
  sideThread,
  startSchemaDb,
  stopSchemaDb,
  world,
} from "./support/schema.ts";

describe.skipIf(!dockerAvailable)("schema on PostgreSQL 17", () => {
  beforeAll(async () => {
    expect((await startSchemaDb()).map(([n, name]) => `${n}_${name}`)).toEqual(expectedSchemaMigrations);
  }, 60_000);

  afterAll(stopSchemaDb);

  test("repository tool accounts bind one owner and immutable repository without stored credentials", async () => {
    const { user } = await world();
    const other = (await world()).user;
    const github = id();
    const connector = id();
    await query(
      "INSERT INTO github_accounts(id,owner_user_id,github_user_id,login,auth_kind,status) VALUES ($1,$2,'10','dev','device','disconnected')",
      [github, user],
    );

    const insert = `INSERT INTO connector_accounts(id,owner_user_id,connector_type,name,namespace,url,transport,auth_kind,status,
      github_account_id,github_repository_id,github_repository_name)
      VALUES ($1::uuid,$2,'github_repository','dev/project',$1::uuid::text,'https://api.github.com','http','github_app','connected',$3,'123','dev/project')`;

    expect(await failure(insert, [connector, other, github])).toContain("github_connector_owner");
    await query(insert, [connector, user, github]);
    expect(await failure(insert, [id(), user, github])).toContain("connector_github_repository");

    for (const edit of [
      "all_projects=true",
      "no_project=true",
      "all_bots=true",
      "credentials='x'::bytea",
      "url='https://example.test'",
      "github_repository_name=NULL",
    ])
      expect(await failure(`UPDATE connector_accounts SET ${edit} WHERE id=$1`, [connector])).toContain(
        "connector_account_binding",
      );
    expect(
      await failure("UPDATE connector_accounts SET github_repository_id='999' WHERE id=$1", [connector]),
    ).toContain("GitHub repository binding is immutable");
  });

  test("bot skills have unique names per bot and their revision records follow bot deletion", async () => {
    const { user } = await world();
    const bot = id();
    const other = id();
    await query(
      `INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
       VALUES ($1,$3,'first','{}','codex','test'),($2,$3,'second','{}','codex','test')`,
      [bot, other, user],
    );
    const insert = "INSERT INTO bot_skills(bot_id,name,description,instructions,revision) VALUES ($1,'triage',$2,$3,1)";
    await query(insert, [bot, null, null]);
    await query(insert, [other, "Triage an issue", "Read the issue."]);
    expect(await failure(insert, [bot, "Duplicate", "Read it."])).toContain("bot_skills_pkey");
    await query("DELETE FROM bots WHERE id=$1", [bot]);
    expect(await query("SELECT bot_id FROM bot_skills WHERE bot_id IN ($1,$2)", [bot, other])).toEqual([
      { bot_id: other },
    ]);
  });

  test("push enqueue honors snoozed parents and expired snooze deadlines", async () => {
    const w = await world();
    const root = await mainThread(w);
    const side = await sideThread(w, { parent: root, root });
    const device = id();

    await query(
      `INSERT INTO mobile_devices (id, owner_user_id, name, platform, token_hash)
       VALUES ($1, $2, 'Phone', 'ios', repeat('a', 64))`,
      [device, w.user],
    );
    await query(
      `INSERT INTO mobile_push_subscriptions
        (device_id, registration_id, registration_hash, encrypted_token, encrypted_preview_key, expires_at)
       VALUES ($1, $2, ''::bytea, ''::bytea, ''::bytea, now() + interval '1 day')`,
      [device, id()],
    );

    await query("UPDATE threads SET snoozed = true WHERE id = $1", [root]);
    await completedTurn(w, root, ["muted root"]);
    await completedTurn(w, side, ["muted side"]);
    await query("UPDATE threads SET snoozed_until = now() - interval '1 minute' WHERE id = $1", [root]);

    const completed = await completedTurn(w, side, ["after expiry"]);

    expect(
      await query("SELECT destination_id, event_id FROM mobile_push_outbox WHERE device_id = $1", [device]),
    ).toEqual([{ destination_id: side, event_id: completed }]);
  });

  test("usage watermarks purge with turns while aggregates remain independent", async () => {
    const w = await world();
    const thread = await mainThread(w);
    const turn = id();
    await query(
      `INSERT INTO turns(id,thread_id,ordinal,status,trigger,input)
      VALUES($1,$2,1,'running','provider','{}'::jsonb)`,
      [turn, thread],
    );
    await query(
      `INSERT INTO usage_buckets(owner_user_id,bucket_start,provider,model,input_tokens,revision)
      VALUES($1,date_trunc('hour',now()),'claude','model',7,1)`,
      [w.user],
    );
    await query(
      `INSERT INTO usage_counters(owner_user_id,subject_id,thread_id,thread_turn_id,provider,model,counter_id,first_bucket,totals)
      VALUES($1,$2,$3,$4::uuid,'claude','model',$4::text,date_trunc('hour',now()),'{}'::jsonb)`,
      [w.user, `thread:${thread}`, thread, turn],
    );
    await query("DELETE FROM turns WHERE id=$1::uuid", [turn]);
    expect(await query("SELECT 1 FROM usage_counters WHERE owner_user_id=$1::uuid", [w.user])).toEqual([]);
    expect(await query("SELECT input_tokens FROM usage_buckets WHERE owner_user_id=$1::uuid", [w.user])).toEqual([
      { input_tokens: 7n },
    ]);
  });

  describe("agent bus", () => {
    const insertCall = `INSERT INTO agent_bus_calls (id, source_thread_id, source_turn_id, tool, arguments, hops, notify, notify_status)
                        VALUES ($1, $2, $3, $4, '{}', $5, $6, $7)`;

    const insertBusTurn = `INSERT INTO turns (id, thread_id, ordinal, status, trigger, agent_call_id, hops, input)
                           VALUES ($1, $2, $3, $4, 'agent_bus', $5, $6, '{}')`;

    test("spawn: call -> agent side thread -> turn (hops 1) -> notify turn back in the caller (hops 2)", async () => {
      const w = await world();
      const main = await mainThread(w);
      const callerTurn = await completedTurn(w, main, ["plan"]);

      const call = id();
      await query(insertCall, [call, main, callerTurn, "spawn_thread", 1, true, "pending"]);
      const side = id();
      await query(
        `INSERT INTO threads (id, project_id, owner_user_id, kind, parent_thread_id, root_thread_id, depth, origin, spawned_by_call_id,
                              runtime, provider, worker_id, workspace_id, cwd, status)
         VALUES ($1, $2, $3, 'side', $4, $4, 1, 'agent', $5, 'worker', 'codex', $6, $7, '/repo', 'idle')`,
        [side, w.project, w.user, main, call, w.worker, w.workspace],
      );
      const sideTurn = id();
      await query(insertBusTurn, [sideTurn, side, 1, "running", call, 1]);
      await query(
        `UPDATE agent_bus_calls SET target_thread_id = $2, target_turn_id = $3, status = 'completed', completed_at = now() WHERE id = $1`,
        [call, side, sideTurn],
      );

      // The side thread finished: deliver the notification as a new turn in the caller.
      const notifyTurn = id();
      await query(insertBusTurn, [notifyTurn, main, 2, "queued", call, 2]);
      await query(`UPDATE agent_bus_calls SET notify_status = 'delivered', notified_turn_id = $2 WHERE id = $1`, [
        call,
        notifyTurn,
      ]);

      const [row] = await query<{ origin: string; spawned_by_call_id: string }>(
        `SELECT origin, spawned_by_call_id FROM threads WHERE id = $1`,
        [side],
      );

      expect(row).toEqual({ origin: "agent", spawned_by_call_id: call });
    });

    test("start_thread records the independent first task and its report", async () => {
      const w = await world();
      const caller = await mainThread(w);
      const target = await mainThread(w);
      const sourceTurn = await completedTurn(w, caller, ["start"]);
      const firstTurn = id();
      const reportTurn = id();
      const call = id();

      expect(await failure(insertCall, [id(), caller, sourceTurn, "start_thread", null, false, null])).toContain(
        "agent_bus_calls_starts_turn",
      );
      await query(insertCall, [call, caller, sourceTurn, "start_thread", 1, true, "pending"]);
      await query(insertBusTurn, [firstTurn, target, 1, "queued", call, 1]);
      await query(insertBusTurn, [reportTurn, caller, 2, "queued", call, 2]);
      await query(
        `UPDATE agent_bus_calls SET target_thread_id=$2, target_turn_id=$3, status='completed', completed_at=now(),
                                    notify_status='delivered', notified_turn_id=$4
         WHERE id=$1`,
        [call, target, firstTurn, reportTurn],
      );

      expect(
        await query("SELECT source_kind, source_thread_id FROM turn_sources WHERE turn_id=$1", [firstTurn]),
      ).toEqual([{ source_kind: "task", source_thread_id: caller }]);
      expect(
        await query("SELECT source_kind, source_thread_id FROM turn_sources WHERE turn_id=$1", [reportTurn]),
      ).toEqual([{ source_kind: "report", source_thread_id: target }]);
    });

    test("integrity rules", async () => {
      const w = await world();
      const main = await mainThread(w);
      const other = await mainThread(w);
      const turn = await completedTurn(w, main, ["x"]);
      const otherTurn = await completedTurn(w, other, ["y"]);

      // Agent-created thread must point at its spawn call.
      expect(
        await failure(
          `INSERT INTO threads (id, project_id, owner_user_id, kind, root_thread_id, origin, runtime, provider, worker_id, workspace_id, cwd)
           VALUES ($1, $2, $3, 'main', $1, 'agent', 'worker', 'claude', $4, $5, '/repo')`,
          [id(), w.project, w.user, w.worker, w.workspace],
        ),
      ).toContain("threads_agent_origin");

      // A successful worktree switch carries hops only for its optional queued continuation.
      const switchCall = `INSERT INTO agent_bus_calls(id,source_thread_id,source_turn_id,tool,arguments,hops,status,completed_at)
        VALUES ($1,$2,$3,'switch_worktree',$4,$5,'completed',now())`;

      const switchArgs = JSON.stringify({ path: "/repo" });
      const withContinuation = JSON.stringify({ path: "/repo", continuation: "Review" });
      expect(await failure(switchCall, [id(), main, turn, switchArgs, 1])).toContain("agent_bus_calls_starts_turn");
      expect(await failure(switchCall, [id(), main, turn, withContinuation, null])).toContain(
        "agent_bus_calls_starts_turn",
      );
      await query(switchCall, [id(), main, turn, switchArgs, null]);
      const switched = id();
      await query(switchCall, [switched, main, turn, withContinuation, 1]);
      // Retention clears arguments and result, preserving the provenance of the turn.
      await query(`UPDATE agent_bus_calls SET arguments='{}',result=NULL WHERE id=$1`, [switched]);

      // Notifications require a notifying tool and consistent delivery state.
      expect(await failure(insertCall, [id(), main, turn, "send_message", null, false, null])).toContain(
        "agent_bus_calls_starts_turn",
      );
      expect(await failure(insertCall, [id(), main, turn, "get_thread", 1, false, null])).toContain(
        "agent_bus_calls_starts_turn",
      );
      expect(await failure(insertCall, [id(), main, turn, "get_thread", null, true, "pending"])).toContain(
        "agent_bus_calls_notify",
      );
      expect(await failure(insertCall, [id(), main, turn, "send_message", 1, true, null])).toContain(
        "agent_bus_calls_notify",
      );
      expect(await failure(insertCall, [id(), main, turn, "send_message", 1, true, "delivered"])).toContain(
        "agent_bus_calls_notify",
      );
      expect(await failure(insertCall, [id(), main, turn, "send_message", 1, true, "steering"])).toContain(
        "agent_bus_calls_notify",
      );
      expect(await failure(insertCall, [id(), main, turn, "send_message", 0, false, null])).toContain(
        "agent_bus_calls_hops_check",
      );
      // Goals are the harness's own: the bus has no goal tools (0011).
      expect(await failure(insertCall, [id(), main, turn, "propose_goal", null, false, null])).toContain(
        "agent_bus_calls_tool_check",
      );

      // A bus turn has hops > 0, a human turn has 0.
      const call = id();
      await query(insertCall, [call, main, turn, "send_message", 1, false, null]);
      expect(await failure(insertBusTurn, [id(), main, 2, "queued", call, 0])).toContain("turns_hops_by_trigger");
      // The notification turn must be in the caller's thread.
      const notified = id();
      await query(insertCall, [notified, main, turn, "send_message", 1, true, "pending"]);
      expect(
        await failure(`UPDATE agent_bus_calls SET notify_status = 'delivered', notified_turn_id = $2 WHERE id = $1`, [
          notified,
          otherTurn,
        ]),
      ).toContain("foreign key");
    });

    test("a turn end says its source: failed -> platform | harness, interrupted -> user | system (0013)", async () => {
      const w = await world();
      const main = await mainThread(w);
      const turn = await completedTurn(w, main, ["x"]);
      expect(await failure(`UPDATE turns SET error_source = 'harness' WHERE id = $1`, [turn])).toContain(
        "turns_error_source_failed",
      );
      expect(await failure(`UPDATE turns SET interrupt_source = 'system' WHERE id = $1`, [turn])).toContain(
        "turns_interrupt_source_interrupted",
      );
      expect(
        await failure(`UPDATE turns SET status = 'failed', error_source = 'model' WHERE id = $1`, [turn]),
      ).toContain("turns_error_source_check");
      await query(
        `UPDATE turns SET status = 'failed', error = 'unexpected status 401', error_source = 'harness', error_code = 'http_connection_failed:401' WHERE id = $1`,
        [turn],
      );
      await query(
        `UPDATE turns SET status = 'interrupted', error = NULL, error_source = NULL, error_code = NULL, interrupt_source = 'system' WHERE id = $1`,
        [turn],
      );
    });
  });

  describe("schedules", () => {
    const insertSchedule = `INSERT INTO schedules (id, thread_id, project_id, kind, prompt, run_at, cron, until, max_runs, next_run_at,
                                                   created_by_user_id, created_by_call_id, hops)
                            VALUES ($1, $2, (SELECT project_id FROM threads WHERE id = $2), $3, 'check CI', $4, $5, $6, $7, $8, $9, $10, $11)`;

    const soon = () => new Date(Date.now() + 600_000);

    test("user schedules may be open-ended; agent schedules must be bounded and extend the chain", async () => {
      const w = await world();
      const thread = await mainThread(w);
      const turn = await completedTurn(w, thread, ["x"]);
      const call = id();
      await query(
        `INSERT INTO agent_bus_calls (id, source_thread_id, source_turn_id, tool, arguments) VALUES ($1, $2, $3, 'schedule_recurring', '{}')`,
        [call, thread, turn],
      );

      await query(insertSchedule, [
        id(),
        thread,
        "recurring",
        null,
        "0 9 * * 1-5",
        null,
        null,
        soon(),
        w.user,
        null,
        0,
      ]);
      await query(insertSchedule, [id(), thread, "recurring", null, "*/30 * * * *", null, 10, soon(), null, call, 1]);
      await query(insertSchedule, [id(), thread, "once", soon(), null, null, null, soon(), null, call, 1]);

      expect(
        await failure(insertSchedule, [
          id(),
          thread,
          "recurring",
          null,
          "*/30 * * * *",
          null,
          null,
          soon(),
          null,
          call,
          1,
        ]),
      ).toContain("schedules_agent_bounded");
      expect(
        await failure(insertSchedule, [id(), thread, "once", soon(), null, null, null, soon(), null, call, 0]),
      ).toContain("schedules_agent_bounded");
      expect(
        await failure(insertSchedule, [id(), thread, "once", soon(), null, null, null, soon(), w.user, null, 2]),
      ).toContain("schedules_user_hops");
      expect(
        await failure(insertSchedule, [id(), thread, "once", soon(), null, null, null, soon(), null, null, 0]),
      ).toContain("schedules_one_creator");
      expect(
        await failure(insertSchedule, [id(), thread, "once", null, "0 9 * * *", null, null, soon(), w.user, null, 0]),
      ).toContain("schedules_kind_fields");
      expect(
        await failure(insertSchedule, [id(), thread, "once", soon(), null, null, null, null, w.user, null, 0]),
      ).toContain("schedules_active_has_next");
    });

    test("a fired schedule is a turn with trigger = schedule", async () => {
      const w = await world();
      const thread = await mainThread(w);
      const schedule = id();
      await query(insertSchedule, [schedule, thread, "once", soon(), null, null, null, soon(), w.user, null, 0]);
      const insertTurn = `INSERT INTO turns (id, thread_id, ordinal, trigger, schedule_id, hops, input) VALUES ($1, $2, $3, $4, $5, 0, '{}')`;
      await query(insertTurn, [id(), thread, 1, "schedule", schedule]);
      expect(await failure(insertTurn, [id(), thread, 2, "schedule", null])).toContain("turns_schedule");
      expect(await failure(insertTurn, [id(), thread, 2, "user", schedule])).toContain("turns_");
    });
  });

  describe("goals", () => {
    const insertGoal = `INSERT INTO goals (id, thread_id, objective, status, created_by, created_by_user_id, token_budget, finished_at)
                        VALUES ($1, $2, 'Migrate auth', $3, $4, $5, $6, $7)`;

    test("one open goal per thread; finished goals do not block a new one", async () => {
      const w = await world();
      const thread = await mainThread(w);
      await query(insertGoal, [id(), thread, "achieved", "user", w.user, null, new Date()]);
      await query(insertGoal, [id(), thread, "active", "user", w.user, null, null]);
      expect(await failure(insertGoal, [id(), thread, "paused", "user", w.user, null, null])).toContain(
        "goals_one_open",
      );
    });

    test("goals the harness set by itself are tracked as they are (no approval or budget gate)", async () => {
      const w = await world();
      // Codex create_goal: the model set it, the platform records it (docs/goals.md).
      await query(insertGoal, [id(), await mainThread(w), "active", "provider", null, null, null]);
      await query(insertGoal, [id(), await mainThread(w), "active", "provider", null, 200_000, null]);
      // Users may set open-ended goals directly.
      await query(insertGoal, [id(), await mainThread(w), "active", "user", w.user, null, null]);
    });

    test("creator columns and finish time are consistent", async () => {
      const w = await world();
      expect(await failure(insertGoal, [id(), await mainThread(w), "active", "user", null, null, null])).toContain(
        "goals_creator",
      );
      expect(
        await failure(insertGoal, [id(), await mainThread(w), "active", "provider", w.user, null, null]),
      ).toContain("goals_creator");
      expect(await failure(insertGoal, [id(), await mainThread(w), "achieved", "user", w.user, null, null])).toContain(
        "goals_finished",
      );
    });

    test("no platform engine: no agent proposals, approvals or platform budgets (0011)", async () => {
      const w = await world();
      expect(await failure(insertGoal, [id(), await mainThread(w), "active", "agent", null, 100_000, null])).toContain(
        "goals_creator",
      );
      expect(await failure(insertGoal, [id(), await mainThread(w), "proposed", "user", w.user, null, null])).toContain(
        "goals_status_check",
      );

      const columns = await query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'goals' ORDER BY ordinal_position`,
      );

      expect(columns.map((c) => c.column_name)).toEqual([
        "id",
        "thread_id",
        "objective",
        "status",
        "token_budget",
        "tokens_used",
        "time_used_seconds",
        "turns_used",
        "last_reason",
        "native_state",
        "created_by",
        "created_by_user_id",
        "created_at",
        "updated_at",
        "finished_at",
        "native_status",
        "error",
        "error_at",
        "resume_after_module_enable",
        "provider_resume_switch_id",
      ]);
    });

    test("goal turns (Claude /goal) point at their goal and do not count as hops", async () => {
      const w = await world();
      const thread = await mainThread(w);
      const goal = id();
      await query(insertGoal, [goal, thread, "active", "user", w.user, null, null]);
      const insertTurn = `INSERT INTO turns (id, thread_id, ordinal, trigger, goal_id, hops, input) VALUES ($1, $2, $3, 'goal', $4, $5, '{}')`;
      await query(insertTurn, [id(), thread, 1, goal, 0]);
      expect(await failure(insertTurn, [id(), thread, 2, null, 0])).toContain("turns_goal");
      expect(await failure(insertTurn, [id(), thread, 2, goal, 1])).toContain("turns_hops_by_trigger");
    });
  });

  describe("worker configuration (0002)", () => {
    const upsert = `INSERT INTO worker_configs (worker_id, version, config, updated_by) VALUES ($1, $2, $3::jsonb, $4)
                    ON CONFLICT (worker_id) DO UPDATE SET version = EXCLUDED.version, config = EXCLUDED.config, updated_at = now()`;

    test("every new version lands in history; a change without a higher version is refused", async () => {
      const w = await world();
      await query(upsert, [w.worker, 1, '{"allowedRoots":["/a"]}', w.user]);
      await query(upsert, [w.worker, 2, '{"allowedRoots":["/a","/b"]}', w.user]);
      expect(await failure(upsert, [w.worker, 2, '{"allowedRoots":[]}', w.user])).toContain("higher version");
      expect(await failure(upsert, [w.worker, 1, '{"allowedRoots":["/a","/b"]}', w.user])).toContain("cannot go back");

      const history = await query<{ version: string }>(
        `SELECT version FROM worker_config_history WHERE worker_id = $1 ORDER BY version`,
        [w.worker],
      );

      expect(history.map((h) => Number(h.version))).toEqual([1, 2]);
    });

    test("the applied report cannot be ahead of the sent version and is recorded as a whole", async () => {
      const w = await world();
      await query(upsert, [w.worker, 3, "{}", w.user]);
      const apply = `UPDATE worker_configs SET applied_version = $2, applied_ok = $3, applied_at = $4 WHERE worker_id = $1`;
      expect(await failure(apply, [w.worker, 4, true, new Date()])).toContain("worker_configs_applied_not_ahead");
      expect(await failure(apply, [w.worker, 3, true, null])).toContain("worker_configs_applied_together");
      await query(apply, [w.worker, 3, false, new Date()]);
    });

    test("secrets: unique name per owner (platform-wide too); a secret in use cannot be deleted", async () => {
      const w = await world();
      const insertSecret = `INSERT INTO secrets (id, owner_user_id, name, ciphertext, key_id, created_by) VALUES ($1, $2, $3, '\\x00', 'k1', $4)`;
      const secret = id();
      await query(insertSecret, [secret, w.user, "cliproxy-key", w.user]);
      expect(await failure(insertSecret, [id(), w.user, "cliproxy-key", w.user])).toContain("secrets_owner_name");
      await query(insertSecret, [id(), null, `platform-${secret.slice(-6)}`, w.user]);
      expect(await failure(insertSecret, [id(), null, `platform-${secret.slice(-6)}`, w.user])).toContain(
        "secrets_owner_name",
      );
      expect(await failure(insertSecret, [id(), w.user, "Bad Name!", w.user])).toContain("secrets_name_check");

      await query(upsert, [w.worker, 1, `{"profiles":[{"id":"proxy","apiKey":{"secretRef":"${secret}"}}]}`, w.user]);
      await query(`INSERT INTO worker_config_secrets (worker_id, secret_id) VALUES ($1, $2)`, [w.worker, secret]);
      expect(await failure(`DELETE FROM secrets WHERE id = $1`, [secret])).toContain("foreign key");
    });
  });

  describe("shared configuration (0075)", () => {
    test("unlinking removes the checkpoint and retains shared records and history", async () => {
      const w = await world();
      const node = `peer-${id()}`;
      await query(
        `INSERT INTO computer_peers (owner_user_id, node_id, name, certificate, fingerprint) VALUES ($1, $2, 'B', 'c', 'f')`,
        [w.user, node],
      );
      await query(`INSERT INTO config_items (owner_user_id,kind,global_id,revision) VALUES ($1,'project','test',1)`, [
        w.user,
      ]);
      await query(`INSERT INTO config_peer_cursors (owner_user_id,node_id,cursor) VALUES ($1,$2,'epoch:1')`, [
        w.user,
        node,
      ]);
      await query(
        `INSERT INTO config_history (owner_user_id,kind,global_id,field,value,hlc,node_id,notice_node_id)
                   VALUES ($1,'project','test','name','"Old name"','1.0.test',$2,$2)`,
        [w.user, node],
      );
      expect(
        await failure(
          `INSERT INTO config_peer_cursors (owner_user_id,node_id,cursor) VALUES ($1,'unknown','epoch:1')`,
          [w.user],
        ),
      ).toContain("foreign key");
      await query(`DELETE FROM computer_peers WHERE owner_user_id = $1 AND node_id = $2`, [w.user, node]);
      expect(await query(`SELECT 1 FROM config_peer_cursors WHERE owner_user_id = $1`, [w.user])).toHaveLength(0);
      expect(await query(`SELECT 1 FROM config_history WHERE owner_user_id = $1`, [w.user])).toHaveLength(1);
      expect(await query(`SELECT 1 FROM config_items WHERE owner_user_id = $1`, [w.user])).toHaveLength(1);
      expect(
        await query(`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'computer_shared_%'`),
      ).toHaveLength(0);
    });
  });

  describe("worker records (0078)", () => {
    test("worker and computer records name their home; copies stay after unlinking until the group prunes them", async () => {
      const w = await world();
      const node = "b".repeat(64);
      await query(
        `INSERT INTO computer_peers (owner_user_id, node_id, name, certificate, fingerprint) VALUES ($1, $2, 'B', 'c', 'f')`,
        [w.user, node],
      );
      const insert = `INSERT INTO config_items (owner_user_id,kind,global_id,home_node_id,revision) VALUES ($1,$2,$3,$4,1)`;
      expect(await failure(insert, [w.user, "worker", id(), ""])).toContain("config_items_home_named");
      expect(await failure(insert, [w.user, "computer", node, ""])).toContain("config_items_home_named");
      await query(insert, [w.user, "worker", id(), node]);
      await query(insert, [w.user, "instance", "claude:native", ""]);
      await query(`DELETE FROM computer_peers WHERE owner_user_id = $1 AND node_id = $2`, [w.user, node]);
      expect(
        await query(`SELECT kind FROM config_items WHERE owner_user_id = $1 AND home_node_id = $2`, [w.user, node]),
      ).toHaveLength(1);
    });
  });

  describe("computer routes (0052)", () => {
    test("routes have a known source, belong to a linked computer and go away with it", async () => {
      const w = await world();
      const node = `peer-${id()}`;
      await query(
        `INSERT INTO computer_peers (owner_user_id, node_id, name, certificate, fingerprint) VALUES ($1, $2, 'B', 'c', 'f')`,
        [w.user, node],
      );
      const insert = `INSERT INTO computer_routes (owner_user_id, node_id, address, source) VALUES ($1, $2, $3, $4)`;
      await query(insert, [w.user, node, "https://192.168.1.20:4100", "lan"]);
      await query(insert, [w.user, node, "https://laptop.example:4100", "manual"]);
      expect(await failure(insert, [w.user, node, "https://10.0.0.2:4100", "guessed"])).toContain(
        "computer_routes_source_check",
      );
      expect(await failure(insert, [w.user, "unknown", "https://10.0.0.2:4100", "lan"])).toContain("foreign key");
      await query(`DELETE FROM computer_peers WHERE owner_user_id = $1 AND node_id = $2`, [w.user, node]);
      expect(await query(`SELECT 1 FROM computer_routes WHERE owner_user_id = $1`, [w.user])).toHaveLength(0);
    });
  });

  describe("computer relay (0053)", () => {
    test("indirect peers cannot be trust pins; owner-scoped grants and mirrors cascade on unlink", async () => {
      const w = await world();
      const other = await world();
      const via = `via-${id()}`;
      const home = `home-${id()}`;
      const recipient = `recipient-${id()}`;
      const peer = `INSERT INTO computer_peers(owner_user_id,node_id,name,certificate,fingerprint) VALUES ($1,$2,'direct','certificate','pin')`;
      await query(peer, [w.user, via]);
      await query(peer, [w.user, recipient]);
      const indirect = `INSERT INTO computer_peers(owner_user_id,node_id,name,certificate,fingerprint,via_node_id,relay_role) VALUES ($1,$2,'indirect',$3,'',$4,'home')`;
      expect(await failure(indirect, [w.user, home, "certificate", via])).toContain("computer_relay_role");
      expect(await failure(indirect, [other.user, home, "", via])).toContain("foreign key");
      await query(indirect, [w.user, home, "", via]);
      await query(`INSERT INTO computer_mirror_state(owner_user_id,origin_node_id) VALUES ($1,$2)`, [w.user, home]);
      const grant = `INSERT INTO computer_relay_grants VALUES ($1,$2,$3)`;
      await query(grant, [w.user, recipient, via]);
      expect(await failure(grant, [other.user, recipient, via])).toContain("foreign key");
      expect(await failure(grant, [w.user, recipient, recipient])).toContain("check");
      await query(`DELETE FROM computer_peers WHERE owner_user_id=$1 AND node_id=$2`, [w.user, via]);
      expect(
        await query(`SELECT 1 FROM computer_peers WHERE owner_user_id=$1 AND node_id=$2`, [w.user, home]),
      ).toHaveLength(0);
      expect(await query(`SELECT 1 FROM computer_mirror_state WHERE owner_user_id=$1`, [w.user])).toHaveLength(0);
      expect(await query(`SELECT 1 FROM computer_relay_grants WHERE owner_user_id=$1`, [w.user])).toHaveLength(0);
    });
  });

  describe("computer moves (0054)", () => {
    test("nothing starts on a frozen thread or bot; one unfinished move per thing; sides keep their own states", async () => {
      const w = await world();
      const thread = await mainThread(w);
      const turn = `INSERT INTO turns (id, thread_id, ordinal, trigger, author_user_id, input) VALUES ($1, $2, $3, 'user', $4, '{}')`;
      await query(turn, [id(), thread, 1, w.user]);
      await query(`UPDATE threads SET moved_to = 'target' WHERE id = $1`, [thread]);
      expect(await failure(turn, [id(), thread, 2, w.user])).toContain("moving to another computer");
      await query(`UPDATE threads SET moved_to = NULL WHERE id = $1`, [thread]);
      await query(turn, [id(), thread, 2, w.user]);
      const bot = id();
      await query(
        `INSERT INTO bots (id, owner_user_id, client_request_id, configuration, provider, provider_instance, moved_to) VALUES ($1, $2, 'r', '{}', 'codex', 'native', 'target')`,
        [bot, w.user],
      );
      expect(
        await failure(`INSERT INTO bot_turns (id, bot_id, client_request_id, input) VALUES ($1, $2, 'c', 'x')`, [
          id(),
          bot,
        ]),
      ).toContain("moving to another computer");
      const move = `INSERT INTO computer_moves (owner_user_id, id, role, peer_node_id, kind, item_id, state) VALUES ($1, $2, $3, 'peer', 'thread', $4, $5)`;
      await query(move, [w.user, id(), "source", thread, "preparing"]);
      expect(await failure(move, [w.user, id(), "target", thread, "prepared"])).toContain("computer_moves_active");
      await query(move, [w.user, id(), "source", thread, "aborted"]);
      expect(await failure(move, [w.user, id(), "source", bot, "prepared"])).toContain("check");
      expect(
        await failure(
          `INSERT INTO computer_moves (owner_user_id, id, role, peer_node_id, kind, item_id, state, payload) VALUES ($1, $2, 'source', 'p', 'bot', $3, 'aborted', '\\x00')`,
          [w.user, id(), bot],
        ),
      ).toContain("check");
    });
  });

  describe("network access (0055)", () => {
    test("one row per gateway, a valid port and a bounded list of names", async () => {
      const w = await world();
      const insert = `INSERT INTO network_access (owner_user_id, port, hostnames) VALUES ($1, $2, $3)`;
      expect(await failure(insert, [w.user, 0, []])).toContain("check");
      expect(await failure(insert, [w.user, 65536, []])).toContain("check");
      expect(await failure(insert, [w.user, 24000, Array.from({ length: 9 }, (_, i) => `host-${i}`)])).toContain(
        "check",
      );
      await query(insert, [w.user, 24000, ["laptop.tailnet.ts.net"]]);
      expect(await query(`SELECT enabled FROM network_access`)).toEqual([{ enabled: false }]);
      // HTTPS over Tailscale (0083): off by default, real ports, the recorded Serve entry is an object.
      expect(await query(`SELECT tailscale_https, tailscale_https_port, tailscale_serve FROM network_access`)).toEqual([
        { tailscale_https: false, tailscale_https_port: null, tailscale_serve: null },
      ]);
      expect(await failure(`UPDATE network_access SET tailscale_https_port = 0`)).toContain("check");
      expect(await failure(`UPDATE network_access SET tailscale_front_port = 70000`)).toContain("check");
      expect(await failure(`UPDATE network_access SET tailscale_serve = '[]'`)).toContain("check");
      expect(await failure(insert, [w.user, 24001, []])).toContain("network_access_pkey");
      await query(`DELETE FROM network_access`);
    });
  });

  test("a gateway using the legacy outbox cannot start, derive, or move a profiled thread", async () => {
    const w = await world();
    const thread = await mainThread(w);
    const digest = "a".repeat(64);

    await query(
      `UPDATE threads SET settings = jsonb_build_object('sandboxProfile', jsonb_build_object('digest', $2::text))
       WHERE id = $1`,
      [thread, digest],
    );

    const start = `INSERT INTO worker_commands (id, worker_id, thread_id, kind, payload, expires_at)
      VALUES ($1, $2, $3, 'startTurn', ''::bytea, now() + interval '1 minute')`;

    expect(await failure(start, [id(), w.worker, thread])).toContain("selected sandbox profile");
    const side = insertSide(w, { parent: thread, root: thread });
    expect(await failure(side.sql, side.params)).toContain("preserving its sandbox profile");
    expect(await failure(`UPDATE threads SET moved_to = 'other' WHERE id = $1`, [thread])).toContain(
      "while a sandbox profile is selected",
    );
    expect(
      await failure(
        `INSERT INTO computer_agent_calls
         (owner_user_id, peer_node_id, call_id, direction, actor_id, actor_kind, operation, hops)
         VALUES ($1, 'target', $2, 'outgoing', $3, 'thread', 'spawn', 1)`,
        [w.user, id(), thread],
      ),
    ).toContain("cannot spawn across computers");
    expect(
      await failure(
        `INSERT INTO threads
         (id, project_id, owner_user_id, kind, root_thread_id, runtime, provider, worker_id, workspace_id, cwd, creation_request_id)
         VALUES ($1, $2, $3, 'main', $1, 'worker', 'claude', $4, $5, '/repo', $6)`,
        [id(), w.project, w.user, w.worker, w.workspace, `worktree-continuation:${thread}:${id()}`],
      ),
    ).toContain("worktree continuation must preserve");

    await query(
      `INSERT INTO worker_commands (id, worker_id, thread_id, kind, payload, expires_at, sandbox_digest)
       VALUES ($1, $2, $3, 'startTurn', ''::bytea, now() + interval '1 minute', $4)`,
      [id(), w.worker, thread, digest],
    );
  });

  test("a gateway using the legacy scheduler cannot discard a selected or inherited policy", async () => {
    const w = await world();
    const parent = await mainThread(w);
    const child = await mainThread(w);
    const schedule = id();
    const binding = { digest: "b".repeat(64) };

    const add = `INSERT INTO schedules (id, project_id, kind, prompt, run_at, next_run_at,
      created_by_user_id, target, new_thread)
      VALUES ($1, $2, 'once', 'Check status', now(), now(), $3, 'new_thread', $4::jsonb)`;

    await query(add, [schedule, w.project, w.user, JSON.stringify({ parentThreadId: parent })]);
    await query(`UPDATE threads SET settings=jsonb_build_object('sandboxProfile', $2::jsonb) WHERE id=$1`, [
      parent,
      JSON.stringify(binding),
    ]);

    const run = `UPDATE threads SET origin='schedule', schedule_id=$2, schedule_run=1 WHERE id=$1`;

    expect(await failure(run, [child, schedule])).toContain("preserving the parent sandbox profile");
    const selected = id();

    await query(add, [selected, w.project, w.user, JSON.stringify({ sandboxProfile: binding })]);
    expect(await failure(run, [child, selected])).toContain("without its sandbox profile");
    expect(await failure("UPDATE schedules SET new_thread='{}'::jsonb WHERE id=$1", [selected])).toContain(
      "requires a compatible gateway",
    );
  });

  test("a gateway using legacy drafts cannot save or send over the selected policy", async () => {
    const w = await world();
    const draft = id();

    await query(
      `INSERT INTO composer_drafts (id, owner_user_id, device_id, target_key, payload, revision, mutation_id,
       sandbox_profile_selected) VALUES ($1, $2, 'desktop', 'workspace', ''::bytea, 1, 'save', true)`,
      [draft, w.user],
    );

    expect(await failure("UPDATE composer_drafts SET payload=decode('12','hex') WHERE id=$1", [draft])).toContain(
      "requires a compatible gateway",
    );

    const claim = `UPDATE composer_drafts SET sending_request_id='send', send_request=decode(repeat('a', $2), 'hex')
      WHERE id=$1`;

    expect(await failure(claim, [draft, 64])).toContain("requires a compatible gateway");
    await query(claim, [draft, 128]);
  });

  describe("agents", () => {
    test("scope/owner and kind/provider are consistent", async () => {
      const w = await world();

      const insert = `INSERT INTO agents (id, scope, owner_user_id, kind, provider, name, slug, created_by)
                      VALUES ($1::uuid, $2, $3, $4, $5, 'A', $1::text, $6)`;

      expect(await failure(insert, [id(), "global", w.user, "sdk", "claude", w.user])).toContain("agents_scope_owner");
      expect(await failure(insert, [id(), "private", w.user, "sdk", "anthropic", w.user])).toContain(
        "agents_kind_provider",
      );
      await query(insert, [id(), "global", null, "sdk", "codex", w.user]);
      await query(insert, [id(), "private", w.user, "chat", "openai", w.user]);
    });
  });
});
