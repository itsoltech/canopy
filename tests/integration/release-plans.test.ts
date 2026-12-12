import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { Provider, ui } from "@canopy/contracts";
import { GatewayStore } from "@canopy/gateway/store";
import { tempDirs } from "@canopy/testing";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { openScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const directory = tempDirs();

type Change = NonNullable<MessageInitShape<typeof ui.ChangeReleasePlanRequestSchema>["change"]>;

async function source(gw: ScriptedTestGateway, name: string) {
  const { api, workerId } = gw;
  const projectId = (await api.createProject({ name })).project!.id;
  const workspaceId = (await api.createWorkspace({ projectId, workerId, rootPath: "/repo/" + name })).workspace!.id;
  const { thread } = await api.createThread({ projectId, workspaceId, provider: Provider.CODEX, initialMessage: name });
  const threadId = thread!.id;

  const state = await eventually(
    () => gw.runtime.runPromise(GatewayStore.use((store) => store.snapshot(threadId))),
    (result) => result.turns[0]?.status === "completed",
  );

  expect(state.turns[0]?.status).toBe("completed");

  return { projectId, threadId, requirement: name + " passes" };
}

const code = (call: Promise<ui.ReleasePlans>) =>
  call.then(
    () => undefined,
    (cause) => ConnectError.from(cause).code,
  );

test("only exact results satisfy a multi-project release, and new work revokes a durable confirmation", async () => {
  const file = join(directory("canopy-release-"), "gateway.sqlite");
  const key = randomBytes(32);
  const options = { worker: { resumeJournal: true } };
  let gw = await openScriptedSqliteTestGateway(file, key, options);

  try {
    const api = await source(gw, "API");
    const docs = await source(gw, "Docs");
    let plan = (await gw.api.changeReleasePlan({ change: { case: "create", value: "May" } })).selected!;
    const read = async () => (await gw.api.getReleasePlans({ releaseId: plan.id })).selected!;

    const write = (change: Change, revision = plan.revision) =>
      gw.api.changeReleasePlan({ releaseId: plan.id, revision, change });

    const save = async (change: Change) => {
      plan = (await write(change)).selected!;
    };

    const confirm = { case: "confirm", value: {} } as const;
    expect(await code(write(confirm))).toBe(Code.FailedPrecondition);
    const original = plan.revision;
    await save({ case: "saveCondition", value: api });
    expect(await code(write({ case: "rename", value: "Concurrent" }, original))).toBe(Code.FailedPrecondition);
    expect(await code(write({ case: "saveCondition", value: { ...docs, projectId: api.projectId } }))).toBe(
      Code.NotFound,
    );
    await save({ case: "saveCondition", value: { ...docs, blocker: "Waiting for review" } });
    expect(plan.readyCount).toBe(0);
    const [first, second] = plan.conditions;
    expect(first?.candidate?.preview).toBe("Echo: API");
    expect(second?.candidate?.preview).toBe("Echo: Docs");

    const pin = (row: ui.ReleaseCondition, result = row.candidate!.ref!) =>
      ({ case: "setEvidence", value: { conditionId: row.id, result } }) as const;

    expect(await code(write(pin(first!, second!.candidate!.ref)))).toBe(Code.FailedPrecondition);
    await save(pin(first!));
    await save(pin(second!));
    expect(plan.readyCount).toBe(1);
    expect(await code(write(confirm))).toBe(Code.FailedPrecondition);
    await save({ case: "saveCondition", value: { ...docs, conditionId: second!.id } });
    expect(plan.canConfirm).toBe(true);
    expect(plan.confirmed).toBe(false);
    await save(confirm);
    expect(plan.confirmed).toBe(true);
    expect(plan.confirmedMs).toBeGreaterThan(0n);
    await gw.close();
    gw = await openScriptedSqliteTestGateway(file, key, options, gw);
    expect(await read()).toEqual(plan);

    gw.worker.holdTurns = true;

    const { turn } = await gw.api.sendMessage({
      threadId: api.threadId,
      text: "Recheck",
      clientRequestId: crypto.randomUUID(),
    });

    const busy = await read();
    expect(busy.confirmed).toBe(false);
    expect(busy.conditions[0]?.threadBlocker).toBe("Work in progress");
    expect(busy.conditions[0]?.state).toBe(ui.ReleaseEvidenceState.STALE);
    expect(await code(write(confirm, busy.revision))).toBe(Code.FailedPrecondition);
    expect(await eventually(async () => gw.worker.started.has(turn!.id), Boolean)).toBe(true);
    gw.worker.finish(api.threadId, turn!.id, "Rechecked");
    plan = await eventually(read, (current) => current.conditions[0]?.candidate?.preview === "Rechecked");
    expect(plan.conditions[0]?.evidence?.preview).toBe("Echo: API");
    expect(plan.conditions[0]?.candidate?.preview).toBe("Rechecked");
    expect(await code(write(pin(first!)))).toBe(Code.FailedPrecondition);
    await save(pin(plan.conditions[0]!));
    expect(plan.canConfirm).toBe(true);
    await save(confirm);
    await gw.api.setThreadArchived({ threadId: docs.threadId, archived: true });
    const missing = await read();
    expect(missing.confirmed).toBe(false);
    expect(missing.conditions[1]).toMatchObject({
      state: ui.ReleaseEvidenceState.UNAVAILABLE,
      threadId: "",
      projectName: "",
      threadTitle: "",
    });
    expect(missing.conditions[1]?.evidence).toBeUndefined();
    await gw.api.setThreadArchived({ threadId: docs.threadId, archived: false });
    plan = await read();
    expect(plan.confirmed).toBe(false);
    await save({ case: "saveCondition", value: { ...docs, requirement: "Review examples", conditionId: second!.id } });
    expect(plan.conditions[1]?.state).toBe(ui.ReleaseEvidenceState.MISSING);
    expect(plan.conditions[1]?.evidence).toBeUndefined();
    expect(plan.readyCount).toBe(1);

    const { user } = await gw.api.getSettings({});
    await gw.api.updateUserSettings({ expectedVersion: user!.version, modules: { enabled: ["bots"] } });
    expect(await code(gw.api.getReleasePlans({ releaseId: plan.id }))).toBe(Code.FailedPrecondition);
    expect(await code(write({ case: "delete", value: {} }))).toBe(Code.FailedPrecondition);
  } finally {
    await gw.close();
  }
}, 30_000);

test("another owner's release and source are indistinguishable from missing records", async () => {
  const gw = await openScriptedSqliteTestGateway(
    join(directory("canopy-release-owner-"), "gateway.sqlite"),
    randomBytes(32),
    {},
  );

  try {
    const other = await gw.runtime.runPromise(GatewayStore.use((s) => s.ensureUser("other@localhost", "Other")));
    const ref = await source(gw, "Private");
    const foreign = Bun.randomUUIDv7();
    const revision = Bun.randomUUIDv7();
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) =>
          sql`INSERT INTO release_plans(id, owner_user_id, name, revision, updated_ms) VALUES(${foreign},${other},'Private',${revision},100)`,
      ),
    );
    expect((await gw.api.getReleasePlans({})).entries).toEqual([]);
    expect(await code(gw.api.getReleasePlans({ releaseId: foreign }))).toBe(Code.NotFound);
    expect(
      await code(gw.api.changeReleasePlan({ releaseId: foreign, revision, change: { case: "delete", value: {} } })),
    ).toBe(Code.NotFound);
    const { selected } = await gw.api.changeReleasePlan({ change: { case: "create", value: "Public" } });

    const add = () =>
      gw.api.changeReleasePlan({
        releaseId: selected!.id,
        revision: selected!.revision,
        change: { case: "saveCondition", value: ref },
      });

    expect((await add()).selected?.conditions[0]?.candidate?.preview).toBe("Echo: Private");
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use((sql) => sql`UPDATE projects SET owner_user_id=${other} WHERE id=${ref.projectId}`),
    );
    const hidden = (await gw.api.getReleasePlans({})).selected!;
    expect(hidden.conditions[0]?.state).toBe(ui.ReleaseEvidenceState.UNAVAILABLE);
    expect(hidden.conditions[0]?.candidate).toBeUndefined();
    expect(hidden.conditions[0]?.projectId).toBe("");
    expect(
      await code(
        gw.api.changeReleasePlan({
          releaseId: hidden.id,
          revision: hidden.revision,
          change: { case: "saveCondition", value: ref },
        }),
      ),
    ).toBe(Code.NotFound);
  } finally {
    await gw.close();
  }
}, 30_000);

test("restoring access or replaying an identical answer never restores an owner's confirmation", async () => {
  const gw = await openScriptedSqliteTestGateway(
    join(directory("canopy-release-replay-"), "gateway.sqlite"),
    randomBytes(32),
    {},
  );

  try {
    const ref = await source(gw, "Billing");
    let plan = (await gw.api.changeReleasePlan({ change: { case: "create", value: "Payments" } })).selected!;

    const save = async (change: Change) => {
      plan = (await gw.api.changeReleasePlan({ releaseId: plan.id, revision: plan.revision, change })).selected!;
    };

    const read = async () => (await gw.api.getReleasePlans({ releaseId: plan.id })).selected!;
    await save({ case: "saveCondition", value: ref });
    const row = plan.conditions[0]!;
    const result = row.candidate!.ref!;
    const choose = { case: "setEvidence", value: { conditionId: row.id, result } } as const;

    await save(choose);
    await save({ case: "confirm", value: {} });
    expect(plan.confirmed).toBe(true);
    const original = plan.revision;

    await gw.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`UPDATE workers SET revoked_at=created_at WHERE id=${gw.workerId}`;
            yield* sql`UPDATE workers SET revoked_at=NULL WHERE id=${gw.workerId}`;
          }),
        ),
      ),
    );

    plan = await read();
    expect(plan.revision).not.toBe(original);
    expect(plan.confirmed).toBe(false);
    expect(plan.canConfirm).toBe(true);
    await save({ case: "confirm", value: {} });
    expect(plan.confirmed).toBe(true);

    // Replaying history can restore the same IDs and sequences without any intervening release read.
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`CREATE TEMP TABLE saved_answer AS SELECT * FROM thread_items
        WHERE thread_id=${ref.threadId} AND item_id=${result.itemId}`;
            yield* sql`DELETE FROM thread_items WHERE thread_id=${ref.threadId} AND item_id=${result.itemId}`;
            yield* sql`INSERT INTO thread_items SELECT * FROM saved_answer`;
            yield* sql`DROP TABLE saved_answer`;
          }),
        ),
      ),
    );

    plan = await read();
    expect(plan.confirmed).toBe(false);
    expect(plan.canConfirm).toBe(false);
    expect(plan.conditions[0]?.state).toBe(ui.ReleaseEvidenceState.UNAVAILABLE);
    expect(plan.conditions[0]?.evidence).toBeUndefined();
    expect(plan.conditions[0]?.candidate?.ref).toEqual(result);
    await save(choose);
    expect(plan.canConfirm).toBe(true);
    expect(plan.confirmed).toBe(false);
  } finally {
    await gw.close();
  }
}, 30_000);
