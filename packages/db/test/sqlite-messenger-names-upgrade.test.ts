import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { targetTables } from "../src/sqlite-import/catalog.ts";
import { SQLITE_SCHEMA_VERSION } from "../src/sqlite-schema/index.ts";
import { upgradeSqliteSchema } from "../src/sqlite-schema/upgrade.ts";
import { openSqliteSchemaSnapshot } from "./support/sqlite-upgrade-snapshots.ts";

test.each([
  { schema: "fresh", version: SQLITE_SCHEMA_VERSION },
  { schema: "v34", version: 34 },
])("$schema scopes messenger names to the owner and clears them on account replacement", ({ version }) => {
  using db = openSqliteSchemaSnapshot(version);
  const owner = randomUUID();
  const other = randomUUID();
  const account = randomUUID();
  db.query(`INSERT INTO users(id,email,display_name,role)
    VALUES(?,'owner@example.org','Owner','admin'),(?,'other@example.org','Other','user')`).run(owner, other);
  db.query(`INSERT INTO messenger_accounts(id,owner_user_id,name,external_id,credentials)
    VALUES(?,?,'Work','TWORK:BAPP',X'00')`).run(account, owner);
  upgradeSqliteSchema(db);
  expect(targetTables(db)).not.toContain("messenger_display_names");

  const save = db.query(`INSERT INTO messenger_display_names(account_id,owner_user_id,channel_id,author_id,name)
    VALUES(?,?,'CTEAM','UANA','Ana')`);

  expect(() => save.run(account, other)).toThrow("FOREIGN KEY constraint failed");
  save.run(account, owner);
  db.query("UPDATE messenger_accounts SET external_id='TOTHER:BAPP' WHERE id=?").run(account);
  expect(db.query("SELECT name FROM messenger_display_names").values()).toEqual([]);
});
