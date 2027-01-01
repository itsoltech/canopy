import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { bots, ui } from "@canopy/contracts";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { tempDir } from "@canopy/testing";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { BotStore } from "../src/bots/store.ts";
import { gatewayRuntime } from "../src/runtime.ts";
import { SettingsStore, unpinRemoteBot } from "../src/store/settings.ts";

const file = join(tempDir("canopy-sqlite-json-subquery-"), "gateway.sqlite");
let runtime: ReturnType<typeof gatewayRuntime>;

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

async function seedOwner() {
  const owner = Bun.randomUUIDv7();
  await runtime.runPromise(
    SqlClient.SqlClient.use(
      (sql) =>
        sql`INSERT INTO users(id, email, display_name, role) VALUES (${owner}, ${owner + "@example.test"}, 'Owner', 'user')`,
    ),
  );

  return owner;
}

test("unpinBot preserves JSON array type and order on non-empty and emptied pinnedBotIds", async () => {
  const owner = await seedOwner();
  const [first, middle, last] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()];

  await runtime.runPromise(
    SettingsStore.use((store) =>
      store.updateUser({
        userId: owner,
        expectedVersion: 0n,
        sidebar: create(ui.SidebarSettingsSchema, { pinnedBotIds: [first, middle, last] }),
      }),
    ),
  );

  const afterMiddle = await runtime.runPromise(unpinRemoteBot(owner, middle));
  expect(afterMiddle?.sidebar?.pinnedBotIds).toEqual([first, last]);

  const [middleType] = await runtime.runPromise(
    SqlClient.SqlClient.use(
      (sql) =>
        sql<{
          kind: string;
        }>`SELECT json_type(settings, '$.sidebar.pinnedBotIds') AS kind FROM user_settings WHERE user_id = ${owner}`,
    ),
  );

  expect(middleType?.kind).toBe("array");
  expect((await runtime.runPromise(SettingsStore.use((store) => store.user(owner)))).sidebar?.pinnedBotIds).toEqual([
    first,
    last,
  ]);

  await runtime.runPromise(unpinRemoteBot(owner, first));
  const afterLast = await runtime.runPromise(unpinRemoteBot(owner, last));
  expect(afterLast?.sidebar?.pinnedBotIds).toEqual([]);

  const [emptyType] = await runtime.runPromise(
    SqlClient.SqlClient.use(
      (sql) =>
        sql<{
          kind: string;
        }>`SELECT json_type(settings, '$.sidebar.pinnedBotIds') AS kind FROM user_settings WHERE user_id = ${owner}`,
    ),
  );

  expect(emptyType?.kind).toBe("array");
  expect((await runtime.runPromise(SettingsStore.use((store) => store.user(owner)))).sidebar?.pinnedBotIds).toEqual([]);
});

test("deleteServer preserves JSON array type and order across non-empty, emptied and omitted mcpServerIds", async () => {
  const owner = await seedOwner();

  const saveServer = (name: string, url: string) =>
    runtime.runPromise(
      BotStore.use((store) =>
        store.saveServer(
          owner,
          create(bots.SaveBotMcpServerRequestSchema, {
            name,
            url,
            transport: "http",
            enabled: true,
          }),
        ),
      ),
    );

  const first = await saveServer("First", "https://mcp-first.example.test");
  const middle = await saveServer("Middle", "https://mcp-middle.example.test");
  const last = await saveServer("Last", "https://mcp-last.example.test");

  const [multiBot, singleBot, emptyBot] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()];

  await runtime.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO bots(id, owner_user_id, client_request_id, configuration, provider, provider_instance)
          VALUES (${multiBot}, ${owner}, 'multi', ${JSON.stringify({ name: "Multi", mcpServerIds: [first.id, middle.id, last.id] })}, 'codex', 'native'),
                 (${singleBot}, ${owner}, 'single', ${JSON.stringify({ name: "Single", mcpServerIds: [middle.id] })}, 'codex', 'native'),
                 (${emptyBot}, ${owner}, 'empty', ${JSON.stringify({ name: "Empty" })}, 'codex', 'native')`;
      }),
    ),
  );

  await runtime.runPromise(BotStore.use((store) => store.deleteServer(owner, middle.id)));

  const types = await runtime.runPromise(
    SqlClient.SqlClient.use(
      (sql) =>
        sql<{
          id: string;
          kind: string;
        }>`SELECT id, json_type(configuration, '$.mcpServerIds') AS kind FROM bots WHERE owner_user_id = ${owner}`,
    ),
  );

  expect(Object.fromEntries(types.map((row) => [row.id, row.kind]))).toEqual({
    [multiBot]: "array",
    [singleBot]: "array",
    [emptyBot]: "array",
  });

  const listed = await runtime.runPromise(BotStore.use((store) => store.list(owner, true)));
  const byId = new Map(listed.map((bot) => [bot.id, bot.configuration?.mcpServerIds]));
  expect(byId.get(multiBot)).toEqual([first.id, last.id]);
  expect(byId.get(singleBot)).toEqual([]);
  expect(byId.get(emptyBot)).toEqual([]);

  await runtime.runPromise(BotStore.use((store) => store.deleteServer(owner, first.id)));
  await runtime.runPromise(BotStore.use((store) => store.deleteServer(owner, last.id)));

  const [finalType] = await runtime.runPromise(
    SqlClient.SqlClient.use(
      (sql) =>
        sql<{
          kind: string;
        }>`SELECT json_type(configuration, '$.mcpServerIds') AS kind FROM bots WHERE id = ${multiBot}`,
    ),
  );

  expect(finalType?.kind).toBe("array");
  const afterAll = await runtime.runPromise(BotStore.use((store) => store.list(owner, true)));
  expect(afterAll.find((bot) => bot.id === multiBot)?.configuration?.mcpServerIds).toEqual([]);
});
