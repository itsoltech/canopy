import { expect, test } from "bun:test";
import { dockerAvailable } from "../src/testing.ts";
import { id, query, runMigrations, startSchemaDbThrough, stopSchemaDb } from "./support/schema.ts";

test.skipIf(!dockerAvailable)(
  "shared chat preserves the positions of historical batch and delivery receipts",
  async () => {
    const owner = id();
    const bot = id();
    const account = id();
    const route = id();
    const chat = id();
    const turn = id();
    const input = id();

    try {
      await startSchemaDbThrough(245);
      await query("INSERT INTO users(id,email,display_name,role) VALUES ($1,'chat@example.test','Owner','user')", [
        owner,
      ]);
      await query(
        "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES ($1,$2,'test','{}','codex','native')",
        [bot, owner],
      );
      await query(
        "INSERT INTO messenger_accounts(id,owner_user_id,name,provider,external_id,credentials) VALUES ($1,$2,'Workspace','slack','T123',''::bytea)",
        [account, owner],
      );
      await query(
        "INSERT INTO bot_channel_routes(id,owner_user_id,bot_id,account_id,channel_ids,user_ids) VALUES ($1,$2,$3,$4,'{C123}','{U1,U2}')",
        [route, owner, bot, account],
      );
      await query(
        "INSERT INTO bot_channel_conversations(id,route_id,channel_id,thread_id,open_until) VALUES ($1,$2,'C123','',now())",
        [chat, route],
      );
      await query(
        "INSERT INTO bot_turns(id,bot_id,client_request_id,input,status,conversation_id) VALUES ($1,$2,'legacy','batch','completed',$3)",
        [turn, bot, chat],
      );
      await query(
        "INSERT INTO bot_channel_inputs(id,conversation_id,turn_id,text,status) VALUES ($1,$2,$3,'batch','applied')",
        [input, chat, turn],
      );
      await query(
        `INSERT INTO bot_channel_messages(conversation_id,message_id,source_message_id,author_id,text,provider_timestamp,received_at,state,input_id) VALUES
      ($1,'100:0','100','U1','First','100',now(),'consumed',$2),($1,'101:0','101','U2','Second','101',now(),'consumed',$2)`,
        [chat, input],
      );
      await query(
        "INSERT INTO messenger_outbound(id,account_id,conversation_id,turn_id,channel_id,thread_id,text,status) VALUES ($1,$2,$3,$4,'C123','','Reply','sent')",
        [id(), account, chat, turn],
      );

      const records = await query(
        `INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,kind,text) VALUES
      (gen_random_uuid(),$1,$2,'activity:received:'||$3,'activity','user','event','Received 2 Slack messages · Workspace · channel C123'),
      (gen_random_uuid(),$1,$2,'activity:sent','activity','user','event','Replied on Slack · Workspace · channel C123')
      RETURNING id,seq`,
        [bot, turn, input],
      );

      const legacy = id();
      await query(
        "INSERT INTO bot_channel_inputs(id,conversation_id,turn_id,text,status) VALUES ($1,$2,$3,'raw steer','applied')",
        [legacy, chat, turn],
      );
      await query(
        `INSERT INTO bot_channel_messages(conversation_id,message_id,source_message_id,author_id,text,provider_timestamp,received_at,state,input_id) VALUES
        ($1,'102:0','102','U2','Older text','102',now(),'consumed',$2)`,
        [chat, legacy],
      );

      const [oldInput] = await query(
        `INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,text) VALUES
        (gen_random_uuid(),$1,$2,'steer:'||$3,'channel',$1::uuid::text,'raw steer') RETURNING id,seq`,
        [bot, turn, legacy],
      );

      await runMigrations();

      const [received, sent] = await query(
        "SELECT id,seq,kind,text,messenger_label FROM bot_messages WHERE bot_id=$1 ORDER BY seq",
        [bot],
      );

      expect(received).toEqual({
        ...records[0],
        kind: "message",
        text: "U1 · First\nU2 · Second",
        messenger_label: "Slack · Workspace · channel C123",
      });
      expect(
        await query(
          "SELECT id,seq,text,messenger_body,messenger_label FROM bot_messages WHERE message_key='steer:'||$1",
          [legacy],
        ),
      ).toEqual([
        {
          ...oldInput,
          text: "raw steer",
          messenger_body: "Older text",
          messenger_label: "U2 · Slack · channel C123",
        },
      ]);
      expect(sent).toEqual({
        ...records[1],
        kind: "message",
        text: "Reply",
        messenger_label: "Slack · Workspace · channel C123",
      });
    } finally {
      await stopSchemaDb();
    }
  },
  30_000,
);
