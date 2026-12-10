import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { Provider, ProviderProfileKind } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { sqliteInstallationId } from "@canopy/db/sqlite-bootstrap";
import { tempDir } from "@canopy/testing";
import { ensureDevUser, gatewayRuntime } from "../../apps/gateway/src/runtime.ts";
import { startTestPostgresServer, testAdmin } from "../../packages/db/src/testing-server.ts";
import { eventually, type TestGateway } from "./support/gateway.ts";
import { startGatewayRpc } from "./support/gateway-rpc.ts";
import { assertPending, assertUngated, acknowledgeAfterRestart } from "./support/server-sqlite-migration.ts";
import { startSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { connectStoredWorker, writeWorkerHistory, resumeWorkerHistory } from "./support/worker-durability.ts";
import { probeRecords } from "./fixtures/instance-probe.ts";
import { upgradeInstallation } from "./support/worker-upgrade-server.ts";

const directory = tempDir("canopy-worker-upgrade-");
const botTrace = join(directory, "bot-provider.jsonl");

async function completeBotTurn(api: TestGateway["api"], botId: string, text: string, request: string) {
  const { turnId } = await api.sendBotMessage({ botId, text, clientRequestId: request });

  for await (const chat of api.watchBotConversation({ botId }, { timeoutMs: 12000 })) {
    const input = chat.messages.find((m) => m.senderId === "user" && m.text === text);
    const answer = chat.messages.find((m) => input && m.seq > input.seq && m.senderId === botId);

    if (!answer || chat.working) continue;
    expect(answer.failed).toBe(false);
    expect(answer.text).toBe("FIXTURE_OK");

    return { turnId, messages: chat.messages.map((m) => ({ id: m.id, seq: m.seq, text: m.text })) };
  }

  throw new Error("The bot conversation closed before the answer arrived");
}

async function seedPostgres(url: string, key: Buffer, marker: string) {
  const runtime = gatewayRuntime({ CANOPY_DATABASE_URL: url, CANOPY_SECRETS_KEY: key.toString("base64") });

  try {
    const userId = await ensureDevUser(runtime, "dev@localhost");
    const rpc = await startGatewayRpc(runtime, userId, key, {});

    try {
      await assertUngated(rpc.api, randomUUID());
      const settings = (await rpc.api.getSettings({})).user!;
      await rpc.api.updateUserSettings({ expectedVersion: settings.version, timezone: "Pacific/Chatham" });
      const state = await writeWorkerHistory({ ...rpc, userId, runtime }, directory);
      await rpc.api.saveProviderInstance({
        harness: Provider.CODEX,
        kind: ProviderProfileKind.NATIVE,
        id: "upgrade-check",
        label: "Upgrade check",
        create: true,
        workerIds: [state.workerId],
        env: [
          { name: "UPGRADE_FIXTURE_VALUE", secret: true, value: marker },
          { name: "BOT_TRACE", value: join(directory, "bot.jsonl") },
          { name: "INSTANCE_TRACE", value: botTrace },
        ],
      });

      await rpc.api.setInstanceModels({
        harness: Provider.CODEX,
        id: "upgrade-check",
        models: { custom: ["fixture-model"] },
      });
      const worker = await connectStoredWorker(rpc, directory, state.configPath);

      try {
        rpc.core.bots.start();

        const bot = (
          await rpc.api.createBot({
            clientRequestId: randomUUID(),
            configuration: {
              name: "Migration bot",
              shape: "round",
              color: "#22aaff",
              provider: Provider.CODEX,
              providerInstance: "upgrade-check",
              model: "fixture-model",
              workerId: state.workerId,
            },
          })
        ).bot!;

        const original = await completeBotTurn(rpc.api, bot.id, "Before migration", "first-bot-turn");

        return { ...state, botId: bot.id, original };
      } finally {
        await worker.close();
      }
    } finally {
      await rpc.close();
    }
  } finally {
    await runtime.dispose();
  }
}

test("a fresh SQLite server accepts owner work and has no PostgreSQL migration to acknowledge", async () => {
  const file = join(directory, "fresh.sqlite");
  const gateway = await startSqliteTestGateway(file, randomBytes(32));

  try {
    await assertUngated(gateway.api, sqliteInstallationId(file)!);
  } finally {
    await gateway.close();
  }
});

test.skipIf(!dockerAvailable)(
  "a PostgreSQL gateway upgrades on startup and resumes its thread and bot sessions after PostgreSQL stops",
  async () => {
    const key = randomBytes(32);
    const marker = randomBytes(24).toString("base64url");
    const pg = await startTestPostgresServer();
    let stopped = false;

    try {
      const admin = testAdmin(pg.port);

      try {
        await admin.unsafe("CREATE DATABASE upgrade_source TEMPLATE canopy_template");
      } finally {
        await admin.close();
      }

      const url = `postgres://postgres:test@127.0.0.1:${pg.port}/upgrade_source`;
      const history = await seedPostgres(url, key, marker);
      const upgraded = upgradeInstallation(directory, url, key);
      mkdirSync(dirname(upgraded.file), { recursive: true });
      {
        using existing = new Database(upgraded.file, { create: true });
        existing.exec("CREATE TABLE previous(id INTEGER PRIMARY KEY); INSERT INTO previous VALUES(42)");
      }

      const before = readFileSync(upgraded.file);
      expect(() => sqliteInstallationId(upgraded.file)).toThrow("no matching authority record");
      expect(await upgraded.refusesStartup(true, "Could not verify or prepare the SQLite database")).toBe(true);
      expect(readFileSync(upgraded.file).equals(before)).toBe(true);
      renameSync(upgraded.file, join(directory, "previous.sqlite"));

      const stop = await upgraded.start();
      let identity: string;

      try {
        identity = sqliteInstallationId(upgraded.file)!;
        expect(identity).toBeTruthy();
        expect(await upgraded.refusesStartup(false, "Gateway startup blocked by a relocation fence")).toBe(true);
        expect(await upgraded.refusesStartup(true, "Could not acquire the SQLite gateway lock")).toBe(true);
        await pg.stop();
        stopped = true;
        await assertPending(
          upgraded.api,
          upgraded.file,
          identity,
          existsSync("/.dockerenv") || existsSync("/run/.containerenv"),
        );
        const worker = await connectStoredWorker(upgraded, directory, history.configPath);

        try {
          expect(worker.link.welcome.persisted.find((p) => p.threadId === history.threadId)?.lastSeq).toBe(
            history.cursor,
          );
        } finally {
          await worker.close();
        }
      } finally {
        await stop();
      }

      await acknowledgeAfterRestart(upgraded.file, key, identity);

      // The old URL remains installed and now points to a stopped server.
      const stopReopened = await upgraded.start();

      try {
        expect(sqliteInstallationId(upgraded.file)).toBe(identity);
        await assertUngated(upgraded.api, randomUUID());
        await upgraded.api.acknowledgeServerSqliteMigration({ installationId: identity });
        expect((await upgraded.api.getSettings({})).user?.timezone).toBe("Pacific/Chatham");
        await resumeWorkerHistory(upgraded, directory, history, async (host) => {
          const matches = await eventually(async () => {
            const profile = host.config?.profiles.find((p) => p.config.id === "upgrade-check");

            return profile?.config.env?.some((v) => v.name === "UPGRADE_FIXTURE_VALUE" && v.value === marker) ?? false;
          }, Boolean);

          expect(matches).toBe(true);

          const again = await upgraded.api.sendBotMessage({
            botId: history.botId,
            text: "Before migration",
            clientRequestId: "first-bot-turn",
          });

          expect(again.turnId).toBe(history.original.turnId);
          const next = await completeBotTurn(upgraded.api, history.botId, "After migration", "second-bot-turn");

          const sessions = probeRecords(botTrace)
            .filter((record) => record.event === "turn")
            .map((record) => record.session);

          expect(sessions).toHaveLength(2);
          expect(sessions[0]).toBeTruthy();
          expect(sessions[1]).toBe(sessions[0]);
          expect(next.turnId).not.toBe(history.original.turnId);
          expect(next.messages.slice(0, history.original.messages.length)).toEqual(history.original.messages);
          expect(next.messages.slice(history.original.messages.length).map((m) => m.text)).toEqual([
            "After migration",
            "FIXTURE_OK",
          ]);
        });
      } finally {
        await stopReopened();
      }
    } finally {
      if (!stopped) await pg.stop();
    }
  },
  90000,
);
