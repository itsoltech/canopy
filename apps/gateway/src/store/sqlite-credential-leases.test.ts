import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { ThreadSecretReceiptSchema, ui, type ThreadSecretDelivery } from "@canopy/contracts";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { Effect, ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { projectSecretLeasesStore } from "./project-secret-leases.ts";
import { projectSecretsStore } from "./project-secrets.ts";
import { inspectSealedSecrets, rotateSealedSecrets } from "./secret-rotation.ts";
import { SecretsKeyRing } from "./secrets-key-ring.ts";
import { threadSecretsStore } from "./thread-secrets.ts";

async function openFixture() {
  const dir = await mkdtemp(join(tmpdir(), "canopy-credential-leases-"));
  const file = join(dir, "gateway.sqlite");
  const runtime = ManagedRuntime.make(sqliteLayer(file));
  const other = ManagedRuntime.make(sqliteLayer(file));

  const owner = randomUUID();
  const project = randomUUID();
  const workspace = randomUUID();
  const workerId = randomUUID();
  const threadId = randomUUID();
  const turnId = randomUUID();

  const key = randomBytes(32);

  const close = async () => {
    await Promise.all([runtime.dispose(), other.dispose()]);
    await rm(dir, { recursive: true, force: true });
  };

  try {
    await bootstrapSqlite({ sqlitePath: file });
    const sql = await runtime.runPromise(SqlClient.SqlClient);
    const epoch = 9_007_199_254_740_993n;
    await runtime.runPromise(
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`INSERT INTO users (id,email,display_name,role) VALUES(${owner},'lease@example.test','Owner','user')`;
          yield* sql`INSERT INTO workers(id,name,credential_hash,owner_user_id) VALUES(${workerId},'computer','fixture',${owner})`;
          yield* sql`INSERT INTO worker_connections(worker_id,instance_id,epoch) VALUES(${workerId},'fixture',${epoch})`;
          yield* sql`INSERT INTO projects(id,name,slug,owner_user_id) VALUES(${project},'Project','project',${owner})`;
          yield* sql`INSERT INTO project_workspaces(id,project_id,worker_id,root_path) VALUES(${workspace},${project},${workerId},'/repo')`;
          yield* sql`INSERT INTO threads(id,owner_user_id,project_id,root_thread_id,kind,runtime,provider,worker_id,workspace_id,cwd,status)
        VALUES(${threadId},${owner},${project},${threadId},'main','worker','codex',${workerId},${workspace},'/repo','running')`;
          yield* sql`INSERT INTO turns(id,thread_id,ordinal,status,trigger,author_user_id,input)
        VALUES(${turnId},${threadId},1,'running','user',${owner},'{}')`;
        }),
      ),
    );

    return {
      runtime,
      other,
      owner,
      project,
      worker: { workerId, epoch },
      source: { threadId, turnId, callId: randomUUID(), itemId: randomUUID() },
      key,
      sql,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

test("SQLite project secret delivery fences competing claims, receipt epochs and expiry", async () => {
  const { runtime, other, owner, project, worker, source, key, sql, close } = await openFixture();

  try {
    const ring = SecretsKeyRing.from(key);
    const projectStore = projectSecretsStore(sql, ring);
    const leases = projectSecretLeasesStore(sql, ring);
    const otherLeases = projectSecretLeasesStore(await other.runPromise(SqlClient.SqlClient), ring);

    const name = "ACCESS";
    const value = randomUUID();

    await runtime.runPromise(projectStore.putProjectSecret(owner, project.toUpperCase(), name, value));
    expect(await runtime.runPromise(projectStore.projectSecretNames(randomUUID(), source.threadId))).toEqual({
      names: [],
    });

    const uppercase = {
      ...source,
      threadId: source.threadId.toUpperCase(),
      turnId: source.turnId.toUpperCase(),
      callId: source.callId.toUpperCase(),
    };

    expect(
      await runtime.runPromise(
        leases.openProjectSecretLease(owner, { ...worker, workerId: worker.workerId.toUpperCase() }, uppercase, name),
      ),
    ).toEqual({
      lease: source.callId,
    });
    const work = (who = owner) => runtime.runPromise(threadSecretsStore(sql, key).secretMaintenance(who));
    expect((await work(randomUUID())).tasks.size).toBe(0);
    expect((await work()).project.has(worker.workerId)).toBe(true);
    await runtime.runPromise(leases.projectSecretLeaseUpdates(owner));
    const deliveries: ThreadSecretDelivery[] = [];

    const send = (delivery: ThreadSecretDelivery) => {
      deliveries.push(delivery);

      return true;
    };

    await Promise.all([
      runtime.runPromise(leases.deliverProjectSecretLeases(owner, worker, send)),
      other.runPromise(otherLeases.deliverProjectSecretLeases(owner, worker, send)),
    ]);
    expect(deliveries).toHaveLength(1);
    const [grant] = deliveries;
    expect(grant).toMatchObject({
      requestId: source.callId,
      revision: 1,
      remove: false,
      login: false,
      memoryOnly: false,
      value: "",
      cwd: "/repo",
    });

    const release = (who = owner) =>
      runtime.runPromise(leases.projectSecretDeliveryValue(who, worker, grant!, () => true));

    expect(await release(randomUUID())).toBeUndefined();
    expect((await release()) === value).toBe(true);

    const receipt = create(ThreadSecretReceiptSchema, {
      threadId: source.threadId,
      turnId: source.turnId,
      requestId: source.callId,
      revision: 1,
      applied: true,
      file: "/private/lease",
    });

    const result = () =>
      runtime.runPromise(leases.projectSecretLeaseResult(owner, worker, source, source.callId, name));

    await runtime.runPromise(leases.receiptProjectSecretLease(owner, { ...worker, epoch: worker.epoch - 1n }, receipt));
    expect(await result()).toMatchObject({ status: "pending" });
    await runtime.runPromise(leases.receiptProjectSecretLease(owner, worker, receipt));
    expect(await result()).toMatchObject({ status: "saved", file: "/private/lease" });
    expect((await work()).tasks.size).toBe(0);
    await runtime.runPromise(
      sql`UPDATE project_secret_leases SET created_at='2000-01-01T00:00:00.000000Z',expires_at='2000-01-01T00:15:00.000000Z' WHERE id=${source.callId}`,
    );
    expect(await release()).toBeUndefined();
    expect((await work()).tasks.has("leaseExpiry")).toBe(true);
    expect((await work()).project.has(worker.workerId)).toBe(true);
    await runtime.runPromise(leases.expireProjectSecretLeases(owner));
    await runtime.runPromise(leases.deliverProjectSecretLeases(owner, worker, send));
    expect(deliveries[1]).toMatchObject({ requestId: source.callId, revision: 2, remove: true, value: "" });
    await runtime.runPromise(leases.receiptProjectSecretLease(owner, worker, receipt));
    expect(
      await runtime.runPromise(
        sql`SELECT applied_revision,file_path FROM project_secret_leases WHERE id=${source.callId}`,
      ),
    ).toEqual([{ applied_revision: 1, file_path: null }]);
    await runtime.runPromise(leases.receiptProjectSecretLease(owner, worker, { ...receipt, revision: 2, file: "" }));
    expect(await result()).toEqual({ request_id: source.callId, status: "expired" });
    expect(
      await runtime.runPromise(
        sql`SELECT applied_revision,file_path FROM project_secret_leases WHERE id=${source.callId}`,
      ),
    ).toEqual([{ applied_revision: 2, file_path: null }]);
  } finally {
    await close();
  }
});

test("SQLite manual secret replay resets receipts and expiry clears ciphertext", async () => {
  const { runtime, owner, worker, source, key, sql, close } = await openFixture();

  try {
    const secrets = threadSecretsStore(sql, key);

    const value = randomUUID();
    const id = source.callId;

    await runtime.runPromise(
      secrets.requestSecret(
        {
          ...source,
          threadId: source.threadId.toUpperCase(),
          turnId: source.turnId.toUpperCase(),
          callId: id.toUpperCase(),
        },
        { label: "Service password" },
      ),
    );
    await expect(runtime.runPromise(secrets.answerSecret(randomUUID(), id, value, false, 60000))).rejects.toThrow(
      "secret request not found",
    );
    await runtime.runPromise(secrets.answerSecret(owner, id, value, false, 60000));
    expect(await runtime.runPromise(secrets.threadSecrets(owner, source.threadId))).toMatchObject([
      { requestId: id, status: "saved" },
    ]);
    const work = (who = owner) => runtime.runPromise(secrets.secretMaintenance(who));
    expect((await work(randomUUID())).manual.size).toBe(0);
    expect((await work()).manual.has(worker.workerId)).toBe(true);
    const delivery = () => runtime.runPromise(secrets.secretDeliveries(worker.workerId));
    expect((await delivery())[0]?.value === value).toBe(true);

    const receipt = create(ThreadSecretReceiptSchema, {
      requestId: id,
      threadId: source.threadId,
      revision: 1,
      file: "/private/file",
      applied: true,
    });

    await runtime.runPromise(secrets.secretReceipt(worker.workerId, receipt));
    const result = () => runtime.runPromise(secrets.secretResult(source.threadId, id));
    expect(await result()).toMatchObject({ status: "saved", file: "/private/file" });
    expect((await work()).tasks.size).toBe(0);
    expect(
      (await runtime.runPromise(secrets.secretDeliveries(worker.workerId.toUpperCase(), true)))[0]?.value === value,
    ).toBe(true);
    expect(await result()).toMatchObject({ status: "pending" });
    await runtime.runPromise(sql`UPDATE thread_secrets SET expires_at='2000-01-01T00:00:00.000000Z' WHERE id=${id}`);
    expect((await work()).tasks.has("expire")).toBe(true);
    await runtime.runPromise(secrets.expireSecrets(owner));
    expect((await delivery())[0]).toMatchObject({ revision: 2, remove: true, value: "" });
    await runtime.runPromise(secrets.secretReceipt(worker.workerId, receipt));
    expect(
      await runtime.runPromise(
        sql`SELECT ciphertext,file_path,status,applied_revision FROM thread_secrets WHERE id=${id}`,
      ),
    ).toEqual([{ ciphertext: null, file_path: null, status: "expired", applied_revision: 0 }]);
  } finally {
    await close();
  }
});

test("SQLite ring-sealed project credentials rotate keys and reject envelopes moved to another row", async () => {
  const { runtime, owner, project, worker, source, key, sql, close } = await openFixture();
  const [a, b] = [randomBytes(32), randomBytes(32)];
  const legacy = SecretsKeyRing.from(key);
  const onA = new SecretsKeyRing(key, new Map([["a-2026", a]]), "a-2026");

  const onB = new SecretsKeyRing(
    key,
    new Map([
      ["a-2026", a],
      ["b-2026", b],
    ]),
    "b-2026",
  );

  const onlyB = new SecretsKeyRing(key, new Map([["b-2026", b]]), "b-2026");
  const values = { OLD: randomUUID(), WITH_A: randomUUID(), WITH_B: randomUUID() };
  const password = randomUUID();

  const stores = (ring: SecretsKeyRing) => ({
    projects: projectSecretsStore(sql, ring),
    leases: projectSecretLeasesStore(sql, ring),
  });

  const put = (ring: SecretsKeyRing, name: keyof typeof values) =>
    runtime.runPromise(stores(ring).projects.putProjectSecret(owner, project, name, values[name]));

  // The worker's way to a project secret: a lease in the running turn, delivered and released.
  const read = async (ring: SecretsKeyRing, name: string) => {
    const { leases } = stores(ring);
    const call = { ...source, callId: randomUUID() };
    await runtime.runPromise(leases.openProjectSecretLease(owner, worker, call, name));
    const sent: ThreadSecretDelivery[] = [];
    await runtime.runPromise(leases.deliverProjectSecretLeases(owner, worker, (delivery) => sent.push(delivery) > 0));
    const grant = sent.find((delivery) => delivery.requestId === call.callId);

    return runtime.runPromise(leases.projectSecretDeliveryValue(owner, worker, grant!, () => true));
  };

  const login = async (ring: SecretsKeyRing, name: string) => {
    const value = await runtime.runPromise(stores(ring).projects.projectLoginValue(owner, source.threadId, name));

    return value && (JSON.parse(value) as { password: string }).password;
  };

  const keyIds = (table: "project_secrets" | "project_logins") =>
    runtime.runPromise(
      sql<{ name: string; key_id: string }>`SELECT name,key_id FROM ${sql.unsafe(table)} ORDER BY name`,
    );

  try {
    await put(legacy, "OLD");
    await runtime.runPromise(
      stores(legacy).projects.putProjectLogin(
        owner,
        create(ui.PutProjectLoginRequestSchema, {
          projectId: project,
          name: "STAGING",
          password,
          login: create(ui.ProjectLoginSchema, { websites: ["https://app.example.test"], username: "fixture" }),
        }),
      ),
    );
    await put(onA, "WITH_A");
    expect(await read(onA, "OLD")).toBe(values.OLD);
    await put(onB, "WITH_B");
    expect([await read(onB, "OLD"), await read(onB, "WITH_A"), await login(onB, "STAGING")]).toEqual([
      values.OLD,
      values.WITH_A,
      password,
    ]);
    expect(await runtime.runPromise(inspectSealedSecrets(sql))).toEqual([
      { table: "project_secrets", keys: { "env-v1": 1, "a-2026": 1, "b-2026": 1 } },
      { table: "project_logins", keys: { "env-v1": 1 } },
    ]);
    // A key that is gone names its ID and nothing else.
    const missing = await read(onA, "WITH_B").then(String, (error: Error) => error.message);
    expect(missing).toContain('key ID "b-2026"');

    const sensitive = [
      ...Object.values(values),
      ...[key, a, b].flatMap((k) => [k.toString("base64"), k.toString("hex")]),
    ];

    expect(sensitive.filter((secret) => missing.includes(secret))).toEqual([]);

    expect(await runtime.runPromise(rotateSealedSecrets(sql, onB))).toEqual([
      { table: "project_secrets", activeKeyId: "b-2026", rewritten: 2, current: 1, changed: 0, unreadable: 0 },
      { table: "project_logins", activeKeyId: "b-2026", rewritten: 1, current: 0, changed: 0, unreadable: 0 },
    ]);
    expect(
      [...(await keyIds("project_secrets")), ...(await keyIds("project_logins"))].map((row) => row.key_id),
    ).toEqual(["b-2026", "b-2026", "b-2026", "b-2026"]);

    // Key A is retired: every row still opens with B alone.
    for (const name of ["OLD", "WITH_A", "WITH_B"] as const) expect(await read(onlyB, name)).toBe(values[name]);
    expect(await login(onlyB, "STAGING")).toBe(password);

    // The same project, another row: the envelope of WITH_A no longer opens as WITH_B.
    await runtime.runPromise(sql`UPDATE project_secrets SET ciphertext=(SELECT ciphertext FROM project_secrets
      WHERE name='WITH_A') WHERE name='WITH_B'`);
    await expect(read(onlyB, "WITH_B")).rejects.toThrow("failed authentication");

    // Back to CANOPY_SECRETS_KEY alone (before a downgrade): a ring without an active key rewrites v1 envelopes.
    const readOnly = new SecretsKeyRing(key, new Map([["b-2026", b]]));
    expect(await runtime.runPromise(rotateSealedSecrets(sql, readOnly))).toMatchObject([
      { rewritten: 2, unreadable: 1 },
      { rewritten: 1, unreadable: 0 },
    ]);
    expect([await read(legacy, "OLD"), await login(legacy, "STAGING")]).toEqual([values.OLD, password]);
  } finally {
    await close();
  }
});
