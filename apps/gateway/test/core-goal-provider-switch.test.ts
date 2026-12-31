import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { CommandResultSchema, CommandSchema, GoalDirective, Provider, SetGoalSchema } from "@canopy/contracts";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { tempDir } from "@canopy/testing";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { GatewayCore } from "../src/core/core.ts";
import { coreGoalAnswered } from "../src/core/core-goals.ts";
import { gatewayRuntime } from "../src/runtime.ts";
import { GatewayStore } from "../src/store/index.ts";

const file = join(tempDir("canopy-goal-switch-wakeup-"), "gateway.sqlite");
let runtime: ReturnType<typeof gatewayRuntime>;
const id = () => Bun.randomUUIDv7();

beforeAll(async () => {
  await bootstrapSqlite({ sqlitePath: file });
  runtime = gatewayRuntime({
    CANOPY_SQLITE_PATH: file,
    CANOPY_SECRETS_KEY: randomBytes(32).toString("base64"),
  });
});

afterAll(async () => {
  await runtime?.dispose();
});

async function seedBlockedSwitch(options: { bindingId: string | null; directive: GoalDirective }) {
  const user = id();
  const worker = id();
  const project = id();
  const workspace = id();
  const thread = id();
  const goal = id();
  const switchTurn = id();
  const commandId = id();

  const intent = {
    provider: "claude",
    profileId: "native",
    sourceProvider: "codex",
    sourceProfileId: "native",
    sourceBindingId: options.bindingId ?? "",
    sourceSessionId: "codex-1",
    continueTurnId: "",
    requestDigest: "digest",
  };

  await runtime.runPromise(
    SqlClient.SqlClient.use((sql) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`INSERT INTO users(id, email, display_name, role) VALUES (${user}, ${user + "@example.test"}, 'Owner', 'user')`;
          yield* sql`INSERT INTO workers(id, name, owner_user_id, credential_hash) VALUES (${worker}, 'w1', ${user}, 'h')`;
          yield* sql`INSERT INTO projects(id, name, owner_user_id, slug) VALUES (${project}, 'Project', ${user}, ${project})`;
          yield* sql`INSERT INTO project_workspaces(id, project_id, worker_id, root_path) VALUES (${workspace}, ${project}, ${worker}, '/repo')`;
          yield* sql`INSERT INTO threads(id, project_id, owner_user_id, kind, root_thread_id, runtime, provider, provider_binding_id, worker_id, workspace_id, cwd, settings, status, provider_thread_id)
            VALUES (${thread}, ${project}, ${user}, 'main', ${thread}, 'worker', 'codex', ${options.bindingId}, ${worker}, ${workspace}, '/repo', '{"permissionMode":"FULL_AUTO"}', 'idle', 'codex-1')`;
          yield* sql`INSERT INTO goals(id, thread_id, objective, status, created_by, created_by_user_id)
            VALUES (${goal}, ${thread}, 'Keep going', 'active', 'user', ${user})`;
          yield* sql`INSERT INTO turns(id, thread_id, ordinal, trigger, author_user_id, status, input, provider_switch)
            VALUES (${switchTurn}, ${thread}, 1, 'user', ${user}, 'queued', '{"text":"switch"}', ${JSON.stringify(intent)})`;
        }),
      ),
    ),
  );

  const setGoal = create(SetGoalSchema, {
    threadId: thread,
    goalId: goal,
    directive: options.directive,
    thread: {
      threadId: thread,
      provider: Provider.CODEX,
      providerThreadId: "codex-1",
      providerBindingId: options.bindingId ?? "",
      cwd: "/repo",
    },
  });

  await runtime.runPromise(
    GatewayStore.use((store) =>
      store.enqueueCommand({
        workerId: worker,
        threadId: thread,
        ttlSeconds: 300,
        command: create(CommandSchema, {
          commandId,
          kind: { case: "setGoal", value: setGoal },
        }),
      }),
    ),
  );

  return { user, thread, goal, switchTurn, commandId, setGoal };
}

test.each([
  { name: "non-PAUSE SetGoal succeeds", bindingId: id(), directive: GoalDirective.RUN, ok: true },
  { name: "no-binding SetGoal PAUSE succeeds", bindingId: null, directive: GoalDirective.PAUSE, ok: true },
  { name: "failed SetGoal settles", bindingId: id(), directive: GoalDirective.RUN, ok: false },
])("coreGoalAnswered wakes a queued provider-switch turn when $name", async ({ bindingId, directive, ok }) => {
  const fixture = await seedBlockedSwitch({ bindingId, directive });
  const core = new GatewayCore({ runtime, instanceId: id(), userId: fixture.user });

  try {
    // While the blocking setGoal command is pending, pumping must not start the provider switch.
    await core.pump(fixture.thread);
    expect(
      await runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql`SELECT id FROM thread_provider_switches WHERE thread_id = ${fixture.thread}`,
        ),
      ),
    ).toEqual([]);

    const result = create(CommandResultSchema, {
      commandId: fixture.commandId,
      ok,
    });

    if (!ok) {
      result.errorCode = "HARNESS_ERROR";
      result.errorMessage = "goal rejected";
    }

    expect(await runtime.runPromise(GatewayStore.use((s) => s.commandDone(fixture.commandId, ok, {})))).toBe(true);
    await coreGoalAnswered(core, fixture.setGoal, result);

    const switches = await runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) =>
          sql<{ id: string; state: string; target_provider: string }>`
            SELECT id, state, target_provider FROM thread_provider_switches WHERE thread_id = ${fixture.thread}`,
      ),
    );

    expect(switches).toEqual([{ id: fixture.switchTurn, state: "preparing", target_provider: "claude" }]);

    const commands = await runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) =>
          sql<{ kind: string; turn_id: string; status: string }>`
            SELECT kind, turn_id, status FROM worker_commands
            WHERE thread_id = ${fixture.thread} AND kind = 'prepareThreadProvider'`,
      ),
    );

    expect(commands).toEqual([{ kind: "prepareThreadProvider", turn_id: fixture.switchTurn, status: "pending" }]);

    if (!ok) {
      const [goalRow] = await runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql<{ error: string | null }>`SELECT error FROM goals WHERE id = ${fixture.goal}`,
        ),
      );

      expect(goalRow?.error).toBe("HARNESS_ERROR: goal rejected");
    }
  } finally {
    await core.stopSweep();
  }
});
