import { expect, test } from "bun:test";
import { dockerAvailable } from "../src/testing.ts";
import { id, query, runMigrations, startSchemaDbThrough, stopSchemaDb } from "./support/schema.ts";

test.skipIf(!dockerAvailable)(
  "Telegram history migration reconstructs group messages and excludes revoked and superseded text",
  async () => {
    const owner = id();
    const bot = id();
    const account = id();
    const route = id();
    const group = id();
    const firstPart = "x".repeat(4000);

    try {
      await startSchemaDbThrough(244);
      await query("INSERT INTO users(id,email,display_name,role) VALUES ($1,'history@example.test','Owner','user')", [
        owner,
      ]);
      await query(
        "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES ($1,$2,'test','{}','codex','native')",
        [bot, owner],
      );
      await query(
        "INSERT INTO messenger_accounts(id,owner_user_id,name,provider,external_id,credentials) VALUES ($1,$2,'News','telegram','telegram:777',''::bytea)",
        [account, owner],
      );
      await query(
        "INSERT INTO bot_channel_routes(id,owner_user_id,bot_id,account_id,channel_ids,user_ids) VALUES ($1,$2,$3,$4,'{-800}','{42}')",
        [route, owner, bot, account],
      );
      await query(
        "INSERT INTO bot_channel_conversations(id,route_id,channel_id,thread_id,open_until) VALUES ($1,$2,'-800','10',now())",
        [group, route],
      );
      await query(
        `INSERT INTO bot_channel_messages(conversation_id,message_id,source_message_id,author_id,text,
          provider_timestamp,received_at,state,source_edited,deleted) VALUES
          ($1,'10:0','10','42',$2,'900',now(),'consumed',false,false),
          ($1,'10:1','10','42',$3,'900',now(),'consumed',false,false),
          ($1,'11:0','11','42','Latest caption','901',now(),'buffered',true,false),
          ($1,'12:0','12','42','Superseded caption','902',now(),'consumed',true,false),
          ($1,'13:0','13','41','Removed author','903',now(),'consumed',false,false),
          ($1,'14:0','14','42','Removed message','904',now(),'buffered',false,true)`,
        [group, `[Message part 1/2]\n${firstPart}`, "[Message part 2/2]\nend"],
      );

      await runMigrations();
      expect(await query("SELECT message_id,text FROM telegram_channel_history ORDER BY message_id")).toEqual([
        { message_id: 10, text: `${firstPart}end` },
        { message_id: 11, text: "Latest caption" },
      ]);
    } finally {
      await stopSchemaDb();
    }
  },
  30_000,
);
