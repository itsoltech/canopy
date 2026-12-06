import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { CommandSchema, Provider, RunBotTurnSchema } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { BotStore } from "../../apps/gateway/src/bots/store.ts";
import { admitBotCommand } from "../../apps/gateway/src/bots/harness-admission.ts";
import { botConversationAccessKey } from "../../apps/gateway/src/bots/conversation-access-key.ts";
import { sharedHistoryReferences } from "../../apps/gateway/src/bots/shared-history.ts";
import { startTestGateway, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const digest = (algorithm: string, value: string) => createHash(algorithm).update(value).digest("hex");

async function createSource(gw: ScriptedTestGateway) {
  const project = (await gw.api.createProject({ name: "Research" })).project!;

  const workspace = (
    await gw.api.createWorkspace({ projectId: project.id, workerId: gw.workerId, rootPath: "/repo/research" })
  ).workspace!;

  const thread = (
    await gw.api.createThread({
      projectId: project.id,
      workspaceId: workspace.id,
      provider: Provider.CODEX,
      clientRequestId: crypto.randomUUID(),
    })
  ).thread!;

  const bot = crypto.randomUUID();
  const account = crypto.randomUUID();

  await gw.runtime.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
      VALUES(${bot},${gw.userId},'bot','{"files":false,"webAccess":true}','codex','native')`;
        yield* sql`INSERT INTO connector_accounts(id,owner_user_id,connector_type,name,namespace,url,transport,auth_kind,status,all_bots,revision,tools)
      VALUES(${account},${gw.userId},'custom','Notes','notes','https://fixture.invalid','http','headers','connected',true,
        9007199254740993,'[{"name":"read","n":9007199254740995}]')`;
      }),
    ),
  );

  return { thread: thread.id, bot, account };
}

test.each(dockerAvailable ? ["sqlite", "postgres"] : ["sqlite"])(
  "[%s] a shared native command admits only verified callbacks and refreshes an unsent command when provenance changes",
  async (database) => {
    const gw = database === "sqlite" ? await startScriptedSqliteTestGateway() : await startTestGateway();

    try {
      await gw.core.bots.stop();
      const { thread, bot, account } = await createSource(gw);
      const owner = gw.userId;

      const { attachment } = await gw.api.uploadAttachment({
        name: "notes.txt",
        data: new TextEncoder().encode("Source notes"),
      });

      const file = attachment!.id;

      await gw.runtime.runPromise(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const store = yield* BotStore;
          const root = yield* store.enqueue(owner, bot, "Owner input", "root", { attachmentIds: [file.toUpperCase()] });
          const parent = (yield* store.claim(owner))!;
          expect(parent.id).toBe(root);

          const call = yield* store.planCall(
            parent,
            "delegate",
            { source: "platform", name: "start_thread", description: "", parameters: {} },
            {},
          );

          yield* sql`INSERT INTO bot_thread_watches(call_id,bot_id,target_thread_id,hops,delivered)
          VALUES(${call.id},${bot},${thread},2,true)`;
          yield* store.finish(parent, "completed", "Started");

          const child = yield* store.enqueue(owner, bot, "Callback", `thread:${call.id}`, {
            sender: thread,
            hops: 2,
            event: true,
          });

          const callback = (yield* store.claim(owner))!;
          expect(callback.id).toBe(child);
          yield* store.finish(callback, "completed", "Received");

          // An indexed file lookup still requires an exact match for the ID published in an activity.
          const postedFiles =
            database === "sqlite"
              ? sql`json_insert(attachments,'$[#]',json_set(attachments->0,'$.id',upper(${file})))`
              : sql`attachments || jsonb_build_array(jsonb_set(attachments->0,'{id}',to_jsonb(upper(${file}))))`;

          yield* sql`INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,text,messenger_label,attachments)
            SELECT ${crypto.randomUUID()},bot_id,${child},'activity:post:receipt','activity','channel','Posted','Slack · channel',${postedFiles}
            FROM bot_messages WHERE turn_id=${root} AND message_key='input'`;
          expect((yield* store.list(owner))[0]).toMatchObject({
            lastMessage: { text: "Posted" },
            lastUnreadMessage: { text: "Received" },
          });
          yield* store.enqueue(owner, bot, "Unverified callback", `thread:${crypto.randomUUID()}`, {
            sender: thread,
            hops: 2,
            event: true,
          });
          yield* store.finish((yield* store.claim(owner))!, "completed", "");
          const current = yield* store.enqueue(owner, bot, "Continue", "followup");
          const turn = (yield* store.claim(owner))!;
          expect(turn.id).toBe(current);
          const history = yield* store.history(turn, false, true);
          expect(history.map((m) => m.text)).toEqual([
            "Owner input",
            "Started",
            "Callback",
            "Received",
            "Posted",
            "Continue",
          ]);
          expect(history[0]?.source).toEqual({ provider: "canopy", sender: "user" });
          expect(history[0]?.ownerMessage).toBe(true);
          expect(history.find((m) => m.text === "Posted")?.attachments).toMatchObject([
            { id: file, name: "notes.txt" },
          ]);
          const retainedRoot = `${root}/${file}`;
          const parentCursor = digest("sha256", retainedRoot + child + "/" + file);
          expect(yield* sharedHistoryReferences(sql, turn)).toEqual([
            { turnId: root, attachments: [{ id: file }] },
            { turnId: child, attachments: [{ id: file }] },
          ]);
          // PostgreSQL's jsonb text and numeric precision determine the persisted worker session access key.
          const tools = digest("md5", '[{"n": 9007199254740995, "name": "read"}]');

          const key = digest(
            "sha256",
            `[null, false, true, null, true, [["${account}", 9007199254740993, "connected", "${tools}", null]]]`,
          );

          expect(yield* botConversationAccessKey(sql, owner, bot)).toBe(key);

          const input = create(RunBotTurnSchema, {
            botId: bot,
            turnId: current,
            configurationKey: `${current}/${key}`,
            sharedSession: { parentCursor },
          });

          const command = create(CommandSchema, { commandId: current, kind: { case: "runBotTurn", value: input } });
          yield* store.harnessCommand(turn, gw.workerId, command);
          expect(yield* sql.withTransaction(admitBotCommand(sql, current, input, true))).toBe(true);

          // A sender string is opaque. It must still match the canonical reference recorded for this watch.
          yield* sql`UPDATE bot_messages SET sender_id=${thread.toUpperCase()} WHERE turn_id=${child} AND message_key='input'`;
          expect((yield* store.history(turn)).map((m) => m.text)).toEqual(["Owner input", "Started", "Continue"]);
          expect(yield* sql.withTransaction(admitBotCommand(sql, current, input, true))).toBe(false);
          expect(
            yield* sql`SELECT status,result->>'errorCode' AS reason,length(payload) AS bytes FROM worker_commands WHERE id=${current}`,
          ).toEqual([{ status: "failed", reason: "BOT_HISTORY_CHANGED", bytes: 0 }]);
          yield* store.refreshBotHistory(turn);
          const reclaimed = (yield* store.claim(owner))!;
          expect(reclaimed.id).toBe(current);
          expect(reclaimed.lease_token).not.toBe(turn.lease_token);

          const replacement = yield* store.harnessCommand(reclaimed, gw.workerId, {
            ...command,
            kind: {
              case: "runBotTurn",
              value: {
                ...input,
                sharedSession: { ...input.sharedSession!, parentCursor: digest("sha256", retainedRoot) },
              },
            },
          });

          expect(replacement.commandId).not.toBe(current);

          if (replacement.kind.case !== "runBotTurn") throw new Error("Missing replacement");
          expect(
            yield* sql.withTransaction(admitBotCommand(sql, replacement.commandId, replacement.kind.value, true)),
          ).toBe(true);
        }),
      );
    } finally {
      await gw.close();
    }
  },
  60_000,
);
