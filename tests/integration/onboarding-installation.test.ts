import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { migrations, migrate } from "@canopy/db";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { dockerAvailable, startPostgres } from "@canopy/db/testing";
import { tempDir } from "@canopy/testing";
import { Effect, ManagedRuntime } from "effect";
import { Migrator, SqlClient } from "effect/sql";
import { offerGatewayOnboarding } from "../../apps/gateway/src/store/gateway-onboarding.ts";
import { recordTarget } from "../../packages/db/src/sqlite-import/publication.ts";
import { startSqliteTestGateway } from "./support/gateway-sqlite.ts";

test("the first SQLite launch enables tips once, independently of the welcome offer", async () => {
  const file = join(tempDir("canopy-onboarding-"), "gateway.sqlite");
  const key = randomBytes(32);
  const initial = await startSqliteTestGateway(file, key);

  try {
    expect(await initial.runtime.runPromise(offerGatewayOnboarding("1.0.0", initial.userId))).toBe(true);
    const user = (await initial.api.getSettings({})).user!;
    expect(user.general?.tipsAndExamples).toBe(true);

    const saved = await initial.api.updateUserSettings({
      expectedVersion: user.version,
      general: { tipsAndExamples: false },
    });

    expect(saved.settings?.general?.tipsAndExamples).toBe(false);
  } finally {
    await initial.close();
  }

  const restarted = await startSqliteTestGateway(file, key);

  try {
    expect(await restarted.runtime.runPromise(offerGatewayOnboarding("1.0.0", restarted.userId))).toBe(true);
    const user = (await restarted.api.getSettings({})).user!;
    expect(user.general?.tipsAndExamples).toBe(false);

    const older = await restarted.api.updateUserSettings({
      expectedVersion: user.version,
      general: { confirmDelete: false },
    });

    expect(older.settings?.general).toMatchObject({ confirmDelete: false, tipsAndExamples: false });
    expect(await restarted.runtime.runPromise(offerGatewayOnboarding("1.1.0", restarted.userId))).toBe(false);
    expect((await restarted.api.getSettings({})).user?.general?.tipsAndExamples).toBe(false);
  } finally {
    await restarted.close();
  }
});

test.each(["restart of the initial version", "PostgreSQL import"] as const)(
  "an existing installation with no settings keeps tips off after a %s",
  async (scenario) => {
    const file = join(tempDir("canopy-existing-onboarding-"), "gateway.sqlite");
    await bootstrapSqlite({ sqlitePath: file });
    {
      using db = new Database(file);

      if (scenario === "PostgreSQL import") recordTarget(db, crypto.randomUUID());
      else db.run("UPDATE gateway_onboarding SET first_version = '1.0.0'");
    }

    const gateway = await startSqliteTestGateway(file, randomBytes(32));

    try {
      expect(await gateway.runtime.runPromise(offerGatewayOnboarding("1.0.0", gateway.userId))).toBe(true);
      const user = (await gateway.api.getSettings({})).user!;
      expect(user.general?.tipsAndExamples).toBe(false);
      expect(user.version).toBe(0n);

      const saved = await gateway.api.updateUserSettings({
        expectedVersion: user.version,
        general: { tipsAndExamples: true },
      });

      const older = await gateway.api.updateUserSettings({
        expectedVersion: saved.settings!.version,
        general: { confirmArchive: true },
      });

      expect(older.settings?.general).toMatchObject({ confirmArchive: true, tipsAndExamples: true });
    } finally {
      await gateway.close();
    }
  },
);

test.skipIf(!dockerAvailable)(
  "a new gateway offers onboarding through restarts of its initial version",
  async () => {
    const pg = await startPostgres({ migrated: true });
    const runtime = ManagedRuntime.make(pg.layer);
    const owner = crypto.randomUUID();

    try {
      await runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) =>
            sql`INSERT INTO users (id,email,display_name,role) VALUES (${owner},'owner@example.test','Owner','admin')`,
        ),
      );
      expect(await runtime.runPromise(offerGatewayOnboarding("1.0.0", owner))).toBe(true);
      expect(await runtime.runPromise(migrate)).toEqual([]);
      expect(await runtime.runPromise(offerGatewayOnboarding("1.0.0", owner))).toBe(true);
      expect(await runtime.runPromise(offerGatewayOnboarding("1.1.0", owner))).toBe(false);
    } finally {
      await runtime.dispose();
      await pg.stop();
    }
  },
  60_000,
);

test.skipIf(!dockerAvailable)(
  "upgrading an existing gateway with no user data never enables onboarding",
  async () => {
    const pg = await startPostgres();
    const runtime = ManagedRuntime.make(pg.layer);

    try {
      await runtime.runPromise(
        Migrator.make({})({
          loader: Effect.map(migrations, (all) => all.filter(([id]) => id < 192)),
          table: "schema_migrations",
        }),
      );
      expect(await runtime.runPromise(migrate)).toContainEqual([192, "gateway_onboarding"]);
      expect(await runtime.runPromise(offerGatewayOnboarding("1.1.0", crypto.randomUUID()))).toBe(false);
    } finally {
      await runtime.dispose();
      await pg.stop();
    }
  },
  60_000,
);
