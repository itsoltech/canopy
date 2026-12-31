import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { tempDirs } from "@canopy/testing";
import { targetTables } from "../src/sqlite-import/catalog.ts";
import { SQLITE_SCHEMA_VERSION } from "../src/sqlite-schema/index.ts";
import { sqliteArchiveVersion, upgradeSqliteFile } from "../src/sqlite-schema/upgrade.ts";
import { openSqliteSchemaFileSnapshot } from "./support/sqlite-upgrade-snapshots.ts";

const directory = tempDirs();

test.each([
  { schema: "fresh", version: SQLITE_SCHEMA_VERSION },
  { schema: "v32", version: 32 },
])("$schema keeps vault permissions local and bound to the bot and entry owner", async ({ version }) => {
  const path = join(directory("canopy-vault-"), "gateway.sqlite");
  const owner = randomUUID();
  const other = randomUUID();
  const bot = randomUUID();
  const otherBot = randomUUID();
  const entry = randomUUID();
  const otherEntry = randomUUID();
  const turn = randomUUID();
  const ciphertext = Uint8Array.of(0xff, 0, 1);
  {
    using db = openSqliteSchemaFileSnapshot(path, version);
    db.query(`INSERT INTO users(id,email,display_name,role)
      VALUES(?,'dev@localhost','Owner','admin'),(?,'other@localhost','Other','user')`).run(owner, other);

    const addBot =
      db.query(`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
      VALUES(?,?,'create','{}','codex','native')`);

    addBot.run(bot, owner);
    addBot.run(otherBot, other);
    await upgradeSqliteFile(db);
    expect(targetTables(db).filter((table) => table.startsWith("personal_vault_"))).toEqual([]);
    const revisions = db.query("SELECT owner_user_id,revision FROM bot_view_clock ORDER BY owner_user_id");
    const before = revisions.values();

    const save = db.query(`INSERT INTO personal_vault_entries(id,owner_user_id,name,origin,kind,fields,ciphertext)
      VALUES(?,?,'Service','https://example.org','login',?,?)`);

    expect(() => save.run(entry, owner, '["email",null]', ciphertext)).toThrow("canopy_string_array");
    expect(() => save.run(entry, owner, '["email"]', "text")).toThrow("BLOB column personal_vault_entries.ciphertext");
    save.run(entry, owner, '["email"]', ciphertext);
    save.run(otherEntry, other, '["email"]', ciphertext);

    const grant = db.query(`INSERT INTO personal_vault_grants(id,owner_user_id,bot_id,entry_id,operation,fields)
      VALUES(?,?,?,?,'fill','["email"]')`);

    expect(() => grant.run(randomUUID(), owner, otherBot, entry)).toThrow("FOREIGN KEY constraint failed");
    expect(() => grant.run(randomUUID(), owner, bot, otherEntry)).toThrow("FOREIGN KEY constraint failed");
    grant.run(randomUUID(), owner, bot, entry);
    grant.run(randomUUID(), other, otherBot, otherEntry);
    expect(() => grant.run(randomUUID(), owner, bot, entry)).toThrow(
      "UNIQUE constraint failed: personal_vault_grants.bot_id",
    );

    const request = db.query(`INSERT INTO personal_vault_requests
      (id,owner_user_id,bot_id,turn_id,origin,operation,fields,details,status)
      VALUES(?,?,?,?,'https://example.org','fill','["email"]',?,'pending')`);

    expect(() => request.run(randomUUID(), owner, otherBot, turn, "{}")).toThrow("FOREIGN KEY constraint failed");
    expect(() => request.run(randomUUID(), owner, bot, turn, "[]")).toThrow("json_type(details)");
    request.run(randomUUID(), owner, bot, turn, "{}");
    expect(revisions.values()).toEqual(before);
  }

  using db = new Database(path);
  db.exec("PRAGMA foreign_keys=ON");
  expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
  expect(db.query("SELECT turn_id FROM personal_vault_requests WHERE bot_id=?").values(bot)).toEqual([[turn]]);
  db.query("DELETE FROM personal_vault_entries WHERE id=?").run(otherEntry);
  const permissions = db.query("SELECT bot_id,entry_id FROM personal_vault_grants");
  expect(permissions.values()).toEqual([[bot, entry]]);
  db.query("DELETE FROM bots WHERE id=?").run(bot);
  expect(permissions.values()).toEqual([]);
  expect(db.query("SELECT id FROM personal_vault_requests").values()).toEqual([]);
  const entries = db.query("SELECT owner_user_id,ciphertext FROM personal_vault_entries");
  expect(entries.values()).toEqual([[owner, ciphertext]]);
  db.query("DELETE FROM users WHERE id=?").run(owner);
  expect(entries.values()).toEqual([]);
});
