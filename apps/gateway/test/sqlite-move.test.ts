import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { open, rm } from "node:fs/promises";
import { join } from "node:path";
import { bootstrapSqlite, sqliteStatus } from "@canopy/db/sqlite-bootstrap";
import { tempDirs } from "@canopy/testing";
import { generateIdentity } from "@canopy/transport/computer-identity";
import { encryptSecret } from "@canopy/db/secrets";
import { exportBundle, importBundle, verifyBundle } from "../src/migration/bundle.ts";
import { writeCutoverFile } from "../src/migration/cutover-files.ts";
import { bundleRequest } from "../src/migration/cutover-protocol.ts";
import { decodeTargetState, type MoveRequest, type DesktopCutoverDevice } from "@canopy/domain/cutover-protocol";
import { handleCutoverTarget } from "../src/migration/cutover-target.ts";
import { inspectLinks } from "../src/migration/inspect-links.ts";
import { inspectDatabaseCapacity, readRestoreReceipt } from "../src/migration/migration-database.ts";
import { commitSourceFence, readFence, requestDrain } from "../src/migration/relocation-fence.ts";
import { RelocationRuntime } from "../src/migration/relocation-fence-runtime.ts";
import { openRelocationDatabase } from "../src/migration/sqlite-relocation.ts";

type Unaddressed<T extends MoveRequest> = T extends MoveRequest ? Omit<T, "runId" | "version"> : never;

const temp = tempDirs();

test.skipIf(process.platform !== "linux")(
  "authenticated SQLite move rehearses an online WAL snapshot, restores a drained source and activates the pinned Desktop",
  async () => {
    const directory = temp("canopy-move-sqlite-");
    const source = join(directory, "source.sqlite");
    const path = join(directory, "target.sqlite");
    const key = randomBytes(32);
    const from = { CANOPY_SQLITE_PATH: source, CANOPY_SECRETS_KEY: key.toString("base64") };
    const to = { CANOPY_SQLITE_PATH: path, CANOPY_MIGRATION_TARGET_CONFIG: join(directory, "target.json") };
    const runId = randomUUID();
    await bootstrapSqlite({ sqlitePath: source });
    const identity = await generateIdentity();
    const ownerId = randomUUID();
    using db = openRelocationDatabase(source);
    db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0");
    db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'dev@localhost','Original','admin')").run(ownerId);
    db.query(
      "INSERT INTO computer_identity(owner_user_id,node_id,name,certificate,private_key) VALUES(?,?,'Local',?,?)",
    ).run(ownerId, identity.nodeId, identity.certificate, encryptSecret(key, identity.privateKey));

    using listener = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls: { cert: identity.certificate, key: identity.privateKey },
      fetch: () => new Response("OK"),
    });

    const ok = [process.execPath, "-e", "process.exit(0)"];
    await writeCutoverFile(
      to.CANOPY_MIGRATION_TARGET_CONFIG,
      JSON.stringify({
        stateDirectory: directory,
        service: { ready: ok, stopped: ok, start: ok, stop: ok },
        networkOrigins: [listener.url.origin],
      }),
    );

    const request = async (input: Unaddressed<MoveRequest> | AsyncIterable<Uint8Array>) => {
      const parts =
        Symbol.asyncIterator in input ? input : [Buffer.from(JSON.stringify({ version: 1, runId, ...input }) + "\n")];

      const result = await handleCutoverTarget(to, ReadableStream.from(parts));

      return decodeTargetState(JSON.stringify(result));
    };

    expect(await inspectLinks(from)).toMatchObject({ source: { nodeId: identity.nodeId }, blockers: [], peers: [] });
    const capacity = await inspectDatabaseCapacity(from);
    expect(await request({ action: "prepare", ...capacity })).toMatchObject({ phase: "prepared" });
    const trial = join(directory, "trial");
    const guard = await RelocationRuntime.open(from);

    try {
      await expect(exportBundle(from, trial, true)).rejects.toThrow("database is in use");
      const snapshot = await exportBundle(from, trial);
      expect(snapshot).toMatchObject({ format: 2, database: { engine: "sqlite", nodeId: identity.nodeId } });
      expect(await request(bundleRequest("trial", runId, trial, from.CANOPY_SECRETS_KEY))).toMatchObject({
        phase: "trialed",
        trial: { archiveSha256: snapshot.archiveSha256, nodeId: identity.nodeId },
      });
      expect(sqliteStatus(path)).toBe("bootstrap");
      await expect(
        importBundle({ ...to, CANOPY_SECRETS_KEY: from.CANOPY_SECRETS_KEY }, trial, { runId }),
      ).rejects.toThrow("matching drained");
      await requestDrain(from, runId);
    } finally {
      await guard.close();
    }

    expect((await readFence(from))?.state).toBe("drained");
    const directoryFinal = join(directory, "final");
    const manifest = await exportBundle(from, directoryFinal, true);
    const keyString = from.CANOPY_SECRETS_KEY;
    const { archiveSha256 } = manifest;
    expect(await request(bundleRequest("import", runId, directoryFinal, keyString))).toMatchObject({
      phase: "restored",
      archiveSha256,
    });
    await expect(RelocationRuntime.open(to)).rejects.toThrow("relocation fence");
    expect(await readRestoreReceipt(to, runId)).toEqual({ runId, archiveSha256 });
    expect(await importBundle({ ...to, CANOPY_SECRETS_KEY: keyString }, directoryFinal, { runId })).toEqual(manifest);
    await commitSourceFence(from, runId);

    const device: DesktopCutoverDevice = {
      id: randomUUID(),
      name: "Desktop",
      platform: "linux",
      tokenHash: randomBytes(32).toString("hex"),
    };

    expect(await request({ action: "activate", archiveSha256, desktopDevice: device })).toMatchObject({
      phase: "active",
      archiveSha256,
    });
    await expect(RelocationRuntime.open(from)).rejects.toThrow("relocation fence");
    const active = await RelocationRuntime.open(to);
    await active.close();
    using restored = openRelocationDatabase(path);
    expect(
      restored
        .query("SELECT owner_user_id FROM mobile_devices WHERE id=? AND token_hash=?")
        .get(device.id, device.tokenHash),
    ).toEqual({ owner_user_id: ownerId });
    expect(
      restored.query("SELECT count(*) AS n FROM audit_log WHERE action='desktop.pair' AND target_id=?").get(device.id),
    ).toEqual({ n: 1 });
    await expect(verifyBundle({ ...from, CANOPY_DEV_USER_EMAIL: "other@localhost" }, directoryFinal)).rejects.toThrow(
      "CANOPY_DEV_USER_EMAIL",
    );
    await expect(
      verifyBundle({ ...from, CANOPY_SECRETS_KEY: randomBytes(32).toString("base64") }, directoryFinal),
    ).rejects.toThrow("authentication failed");

    await rm(path);
    await expect(importBundle({ ...to, CANOPY_SECRETS_KEY: keyString }, directoryFinal, { runId })).rejects.toThrow(
      "authoritative SQLite database is missing",
    );
    const handle = await open(join(directoryFinal, "database.dump"), "r+");

    try {
      await handle.write(Buffer.from([0]), 0, 1, 0);
    } finally {
      await handle.close();
    }

    await expect(verifyBundle(from, directoryFinal)).rejects.toThrow("digest does not match");
  },
);
