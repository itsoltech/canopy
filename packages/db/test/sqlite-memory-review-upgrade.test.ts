import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { targetTables } from "../src/sqlite-import/catalog.ts";
import { SQLITE_SCHEMA_VERSION } from "../src/sqlite-schema/index.ts";
import { upgradeSqliteFile } from "../src/sqlite-schema/upgrade.ts";
import { openSqliteSchemaSnapshot } from "./support/sqlite-upgrade-snapshots.ts";

test.each([
  { schema: "fresh", version: SQLITE_SCHEMA_VERSION },
  { schema: "v36", version: 36 },
])("$schema keeps note review opt-in and binds suggestions to one scope", async ({ version }) => {
  using db = openSqliteSchemaSnapshot(version);
  const owner = randomUUID();
  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'dev@localhost','Owner','admin')").run(owner);
  db.query("INSERT INTO memory_reflection_settings(owner_user_id,enabled) VALUES(?,1)").run(owner);

  const note = (bot: string) => {
    const id = randomUUID();
    db.query(
      "INSERT OR IGNORE INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES(?,?,?,'{}','codex','native')",
    ).run(bot, owner, bot);
    db.query("INSERT OR IGNORE INTO agent_memory_scopes(owner_user_id,bot_id) VALUES(?,?)").run(owner, bot);
    db.query(
      "INSERT INTO agent_memory_notes(id,owner_user_id,scope_key,title,body) VALUES(?,?,?,'Test','Content')",
    ).run(id, owner, "bot:" + bot);

    return id;
  };

  const bot = randomUUID();
  const target = note(bot);
  const source = note(bot);
  const unrelated = note(randomUUID());
  await upgradeSqliteFile(db);
  expect(db.query("SELECT enabled FROM memory_reflection_settings").values()).toEqual([[1]]);
  expect(db.query("SELECT enabled FROM memory_note_reviews").values()).toEqual([]);
  expect(targetTables(db).filter((name) => name.startsWith("memory_note_"))).toEqual([]);

  const insert =
    db.query(`INSERT INTO memory_note_suggestions(id,owner_user_id,scope_key,note_id,note_revision,evidence_id,evidence_revision,action,reason,proposed_body)
    VALUES(?,?,?,?,1,?,1,'update','New evidence','Replacement')`);

  const propose = (evidence: string) => insert.run(randomUUID(), owner, "bot:" + bot, target, evidence);
  expect(() => propose(unrelated)).toThrow("FOREIGN KEY constraint failed");
  propose(source);
  db.query("UPDATE agent_memory_notes SET revision=revision+1 WHERE id=?").run(source);
  expect(db.query("SELECT reason FROM memory_note_suggestions").values()).toEqual([]);
});
