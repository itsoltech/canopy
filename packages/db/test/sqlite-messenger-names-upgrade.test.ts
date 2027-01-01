import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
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

  const save = db.query(`INSERT INTO messenger_display_names(account_id,owner_user_id,channel_id,author_id,name)
    VALUES(?,?,'CTEAM','UANA','Ana')`);

  expect(() => save.run(account, other)).toThrow("FOREIGN KEY constraint failed");
  save.run(account, owner);
  db.query("UPDATE messenger_accounts SET external_id='TOTHER:BAPP' WHERE id=?").run(account);
  expect(db.query("SELECT name FROM messenger_display_names").values()).toEqual([]);
});

test.each([
  { schema: "fresh", version: SQLITE_SCHEMA_VERSION },
  { schema: "v44", version: 44 },
])("$schema binds editable posts to confirmed receipts and the original account", ({ version }) => {
  using db = openSqliteSchemaSnapshot(version);
  const owner = randomUUID();
  const other = randomUUID();
  const account = randomUUID();
  const bot = randomUUID();
  const turn = randomUUID();
  const call = randomUUID();
  db.query(`INSERT INTO users(id,email,display_name,role)
    VALUES(?,'owner@example.org','Owner','admin'),(?,'other@example.org','Other','user')`).run(owner, other);
  db.query(`INSERT INTO messenger_accounts(id,owner_user_id,name,external_id,credentials)
    VALUES(?,?,'Work','TWORK:BAPP',X'00')`).run(account, owner);
  db.query(`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
    VALUES(?,?,'create','{}','codex','native')`).run(bot, owner);
  db.query("INSERT INTO bot_turns(id,bot_id,client_request_id,input) VALUES(?,?,'post','Post')").run(turn, bot);

  const insert = db.query(`INSERT INTO bot_tool_calls(id,turn_id,call_key,tool,arguments,status,result)
    VALUES(?,?,?,'{"source":"platform","name":"post_slack_message"}',?,'completed',?)`);

  const args = JSON.stringify({ account_id: account, channel: "CTEAM", message: "Release" });
  const receipt = (url: string) => ({ confirmation: `Posted in Slack as Canopy. ${url}`, url });
  insert.run(
    call,
    turn,
    "sent",
    args,
    JSON.stringify(receipt("https://app.slack.com/archives/CTEAM/p1700000000000012")),
  );
  insert.run(
    randomUUID(),
    turn,
    "other",
    args,
    JSON.stringify(receipt("https://app.slack.com/archives/COTHER/p1700000000000013")),
  );
  insert.run(
    randomUUID(),
    turn,
    "failed",
    args,
    JSON.stringify({ ...receipt("https://app.slack.com/archives/CTEAM/p1700000000000014"), error: "unknown" }),
  );
  const ambiguous = JSON.stringify(receipt("https://app.slack.com/archives/CTEAM/p1700000000000015"));
  insert.run(randomUUID(), turn, "first", args, ambiguous);
  insert.run(randomUUID(), turn, "second", args, ambiguous);
  upgradeSqliteSchema(db);

  const put = db.query(`INSERT INTO messenger_posts(account_id,owner_user_id,channel_id,message_id,bot_call_id,body)
    VALUES(?,?,'CTEAM','1700000000.000012',?,'Release')`);

  if (version === SQLITE_SCHEMA_VERSION) put.run(account, owner, call);
  expect(db.query("SELECT bot_call_id, message_id, body, version FROM messenger_posts").values()).toEqual([
    [call, "1700000000.000012", "Release", 1],
  ]);
  expect(() => db.query("UPDATE messenger_posts SET owner_user_id=?").run(other)).toThrow("FOREIGN KEY");
  db.query("UPDATE messenger_accounts SET external_id='TOTHER:BAPP' WHERE id=?").run(account);
  expect(db.query("SELECT message_id FROM messenger_posts").values()).toEqual([]);
});
