import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { join } from "node:path";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { tempDir } from "@canopy/testing";
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { createSqliteSchema } from "../../../../packages/db/src/sqlite-schema/index.ts";
import { storeHooksLayer } from "../store-hooks.ts";
import { BotStore } from "./store.ts";
import { PLATFORM_TOOLS } from "./policy.ts";

function withStore<E>(effect: Effect.Effect<void, E, SqlClient.SqlClient | BotStore>) {
  const file = join(tempDir("canopy-bot-pool-"), "gateway.sqlite");
  const db = new Database(file, { create: true });
  createSqliteSchema(db);

  const layer = BotStore.layer(Buffer.alloc(32)).pipe(
    Layer.provide(storeHooksLayer),
    Layer.provideMerge(sqliteLayer(file)),
  );

  return Effect.runPromise(effect.pipe(Effect.provide(layer))).finally(() => db.close());
}

const fixture = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* BotStore;
  const owner = Bun.randomUUIDv7();
  const bot = Bun.randomUUIDv7();
  const project = Bun.randomUUIDv7();
  const workspace = Bun.randomUUIDv7();
  const worker = Bun.randomUUIDv7();
  yield* sql`INSERT INTO users(id,email,display_name,role) VALUES(${owner},'owner@example.test','Owner','user')`;
  yield* sql`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
      VALUES(${bot},${owner},'agent','{"approvalPolicy":"full_auto"}','codex','native')`;
  yield* sql`INSERT INTO projects(id,name,slug,owner_user_id) VALUES(${project},'Reports','reports',${owner})`;
  yield* sql`INSERT INTO workers(id,name,credential_hash,owner_user_id) VALUES(${worker},'Source',${worker},${owner})`;
  yield* sql`INSERT INTO project_workspaces(id,project_id,worker_id,root_path) VALUES(${workspace},${project},${worker},'/repo')`;
  yield* sql`INSERT INTO worker_pool_policies(owner_user_id,pool_id,template_hash,policy)
        VALUES(${owner},'build','hash','{"enabled":true,"poolId":"build"}')`;
  yield* store.enqueue(owner, bot, "Start the build", Bun.randomUUIDv7());
  const turn = (yield* store.claim(owner))!;
  const tool = PLATFORM_TOOLS.find((t) => t.name === "start_thread")!;

  const args = {
    pool_id: "build",
    project_id: project,
    workspace_id: workspace,
    provider: "codex",
    provider_instance: "build",
    prompt: "Build",
  };

  return { sql, store, owner, bot, turn, tool, args };
});

test("bot pool admission binds the approved pool and rechecks project access at commit", () =>
  withStore(
    Effect.gen(function* () {
      const { sql, store, owner, bot, turn, tool, args } = yield* fixture;
      const call = yield* store.planCall(turn, "call", tool, args);

      const admit = (pool: string) =>
        store.admitWorkerAction(turn, { ...call, arguments: { ...args, pool_id: pool } }, owner);

      expect((yield* Effect.flip(admit("build"))).message).toContain("needs approval");
      yield* sql`INSERT INTO bot_approvals(id,bot_id,turn_id,kind,prompt,status,answered_at)
      VALUES(${call.id},${bot},${turn.id},'approval','Start the build','approved','2026-03-01T10:00:00.000000Z')`;
      expect((yield* Effect.flip(admit("other"))).message).toContain("pool request changed");
      expect(yield* admit("build")).toBeUndefined();
      yield* sql`UPDATE bots SET configuration='{"approvalPolicy":"full_auto","projectScope":{"allProjects":false,"projectIds":[]}}' WHERE id=${bot}`;
      const commit = store.action(turn, call, Effect.succeed({ thread_id: Bun.randomUUIDv7() }), owner);
      expect((yield* Effect.flip(commit)).message).toContain("outside the bot");
    }),
  ));

test("automatic requests still respect decisions, the live policy and the originating turn", () =>
  withStore(
    Effect.gen(function* () {
      const { sql, store, owner, bot, turn, tool, args } = yield* fixture;
      const grantId = Bun.randomUUIDv7();

      const policy = {
        poolId: "build",
        enabled: true,
        automation: { source: "copy", grantId, botApproval: "automatic", allBots: true },
      };

      yield* sql`UPDATE worker_pool_policies SET policy=${JSON.stringify(policy)}`;
      const call = yield* store.planCall(turn, "automatic", tool, args);
      const admit = store.admitWorkerAction(turn, call, owner);
      expect(yield* admit).toBeUndefined();

      const forwarding = yield* store.planCall(turn, "files", tool, { ...args, attachment_ids: [Bun.randomUUIDv7()] });
      expect((yield* Effect.flip(store.admitWorkerAction(turn, forwarding, owner))).message).toContain(
        "needs approval",
      );

      const approval = yield* store.approval(turn, call, "Start", false);
      expect((yield* Effect.flip(admit)).message).toContain("needs approval");
      yield* store.answer(
        owner,
        create(bots.AnswerBotApprovalRequestSchema, { approvalId: approval.id, approve: false }),
      );
      expect((yield* Effect.flip(admit)).message).toContain("needs approval");

      const next = yield* store.planCall(turn, "next", tool, args);
      expect(yield* store.admitWorkerAction(turn, next, owner)).toBeUndefined();
      yield* sql`UPDATE worker_pool_policies SET policy=json_set(policy,'$.automation.grantId',${Bun.randomUUIDv7()})`;
      const commit = store.action(turn, next, Effect.succeed({ thread_id: Bun.randomUUIDv7() }), owner);
      expect((yield* Effect.flip(commit)).message).toContain("settings changed");
      const retried = yield* store.planCall(turn, "next", tool, args);
      expect((yield* Effect.flip(store.admitWorkerAction(turn, retried, owner))).message).toContain("settings changed");

      yield* store.finish(turn, "completed", "");
      yield* store.enqueue(owner, bot, "Build", "system-event", { sender: "system", event: true });
      const system = (yield* store.claim(owner))!;
      const eventCall = yield* store.planCall(system, "event", tool, args);
      expect((yield* Effect.flip(store.admitWorkerAction(system, eventCall, owner))).message).toContain(
        "private owner request",
      );
    }),
  ));

test("an owner-created routine can use a grant but a parked approval cannot follow its replacement", () =>
  withStore(
    Effect.gen(function* () {
      const { sql, store, owner, bot, turn, tool, args } = yield* fixture;
      const createRoutine = PLATFORM_TOOLS.find((t) => t.name === "create_routine")!;
      const { id } = yield* store.planCall(turn, "schedule", createRoutine, {});
      yield* sql`INSERT INTO bot_routines(id,bot_id,title,instructions,cron,schedule_text,hops,next_run_at)
      VALUES(${id},${bot},'Build','Build','0 8 * * *','Daily',1,'2027-01-01T08:00:00.000000Z')`;
      yield* store.finish(turn, "completed", "");
      yield* store.enqueue(owner, bot, "Build", `routine:${id}:2026-02-01T08:00:00.000Z`, {
        sender: "system",
        event: true,
        hops: 1,
        routineId: id,
        routineTitle: "Build",
      });
      const run = (yield* store.claim(owner))!;

      const grant = (botApproval: string) =>
        sql`UPDATE worker_pool_policies SET policy=${JSON.stringify({
          poolId: "build",
          enabled: true,
          automation: { source: "copy", botApproval, botIds: [bot], grantId: Bun.randomUUIDv7() },
        })}`;

      yield* grant("automatic");
      const automatic = yield* store.planCall(run, "automatic", tool, args);
      expect(yield* store.admitWorkerAction(run, automatic, owner)).toBeUndefined();

      yield* grant("ask");
      const call = yield* store.planCall(run, "ask", tool, args);
      const card = yield* store.approval(run, call, "Start", false);
      expect(card.parked).toBe(true);
      yield* store.finish(run, "completed", "");
      yield* store.answer(owner, create(bots.AnswerBotApprovalRequestSchema, { approvalId: card.id, approve: true }));
      const continuation = (yield* store.claim(owner))!;
      const request = (yield* store.resumeCall(continuation))!;
      const approved = yield* store.planCall(continuation, request.id, tool, request.arguments);
      const admit = store.admitWorkerAction(continuation, approved, owner);
      expect(yield* admit).toBeUndefined();
      yield* grant("automatic");
      expect((yield* Effect.flip(admit)).message).toContain("settings changed");
    }),
  ));
