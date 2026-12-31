import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { tempDir } from "@canopy/testing";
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
