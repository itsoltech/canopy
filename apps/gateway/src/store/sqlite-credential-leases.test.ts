import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { ThreadSecretReceiptSchema, type ThreadSecretDelivery } from "@canopy/contracts";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { Effect, ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { projectSecretLeasesStore } from "./project-secret-leases.ts";
import { projectSecretsStore } from "./project-secrets.ts";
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
    const projectStore = projectSecretsStore(sql, key);
    const leases = projectSecretLeasesStore(sql, key);
    const otherLeases = projectSecretLeasesStore(await other.runPromise(SqlClient.SqlClient), key);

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
    await runtime.runPromise(
      sql`UPDATE project_secret_leases SET created_at='2000-01-01T00:00:00.000000Z',expires_at='2000-01-01T00:15:00.000000Z' WHERE id=${source.callId}`,
    );
    expect(await release()).toBeUndefined();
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
    expect(
      (await runtime.runPromise(secrets.secretDeliveries(worker.workerId.toUpperCase(), true)))[0]?.value === value,
    ).toBe(true);
    expect(await result()).toMatchObject({ status: "pending" });
    await runtime.runPromise(sql`UPDATE thread_secrets SET expires_at='2000-01-01T00:00:00.000000Z' WHERE id=${id}`);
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
