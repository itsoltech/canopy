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
  { schema: "v33", version: 33 },
])("$schema binds connector batches to a local bot and account with the same owner", async ({ version }) => {
  const path = join(directory("connector-batches-"), "gateway.sqlite");

  const owner = randomUUID(),
    other = randomUUID(),
    bot = randomUUID(),
    account = randomUUID(),
    batch = randomUUID();

  {
    using db = openSqliteSchemaFileSnapshot(path, version);
    db.query(`INSERT INTO users(id,email,display_name,role)
VALUES(?,'dev@localhost','Owner','admin'),(?,'other@localhost','Other','user')`).run(owner, other);
    db.query(`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
VALUES(?,?,'create','{}','codex','native')`).run(bot, owner);

    const addAccount = db.query(
      `INSERT INTO connector_accounts(id,owner_user_id,connector_type,name,namespace,url,transport,auth_kind,status) VALUES (?,?,'custom','Catalog',?,'https://example.org','http','headers','connected')`,
    );

    const otherAccount = randomUUID();
    addAccount.run(account, owner, "one");
    addAccount.run(otherAccount, other, "two");
    await upgradeSqliteFile(db);
    expect(targetTables(db)).not.toContain("bot_connector_batches");

    const save =
      db.query(`INSERT INTO bot_connector_batches(id,owner_user_id,bot_id,account_id,account_revision,operation,fingerprint,items_json,call_id)
VALUES (?,?,?,?,'1','publish','task','[{"status":"unknown"}]',?)`);

    expect(() => save.run(batch, owner, bot, otherAccount, batch)).toThrow("FOREIGN KEY constraint failed");
    expect(() => save.run(batch, other, bot, otherAccount, batch)).toThrow("FOREIGN KEY constraint failed");
    save.run(batch, owner, bot, account, batch);
  }

  using db = new Database(path);
  db.exec("PRAGMA foreign_keys=ON");
  expect(sqliteArchiveVersion(db)).toBe(SQLITE_SCHEMA_VERSION);
  const items = db.query("SELECT items_json FROM bot_connector_batches WHERE id=?");
  expect(items.values(batch)).toEqual([['[{"status":"unknown"}]']]);
  db.query("DELETE FROM connector_accounts WHERE id=?").run(account);
  expect(items.values(batch)).toEqual([]);
});
