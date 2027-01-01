import { expect } from "bun:test";
import { Provider, type bots } from "@canopy/contracts";
import type { TestGateway } from "./gateway.ts";

/** Persisted chat with an old approval-heavy thread, recent conversation and a routine's message_user output. */
export async function seedBotChatHistory(gateway: TestGateway) {
  const query = (sql: string, params: unknown[] = []) => gateway.core.linkedAgents.query(sql, params);

  const bot = (
    await gateway.api.createBot({
      configuration: {
        name: "Learning",
        shape: "round",
        color: "#e34a4a",
        provider: Provider.CODEX,
        providerInstance: "native",
        model: "gpt-6.1-sol",
      },
      clientRequestId: crypto.randomUUID(),
    })
  ).bot!.id;

  const project = (await gateway.api.createProject({ name: "Lessons" })).project!.id;

  const workspace = (
    await gateway.api.createWorkspace({ projectId: project, workerId: gateway.workerId, rootPath: "/repo/lessons" })
  ).workspace!.id;

  const thread = (
    await gateway.api.createThread({
      projectId: project,
      workspaceId: workspace,
      provider: Provider.CODEX,
      title: "Lesson HTML",
      clientRequestId: crypto.randomUUID(),
    })
  ).thread!.id;

  await query("INSERT INTO bot_started_threads(thread_id,bot_id) VALUES($1,$2)", [thread, bot]);

  for (let n = 1; n <= 105; n++) {
    await query(
      `INSERT INTO interaction_requests(id,thread_id,kind,tool_name,request,status,routed_to,answered_by,answered_at,created_at)
      VALUES($1,$2,'permission','Bash','{"command":"git status --short"}','allowed','human',$3,
        strftime('%Y-%m-%dT%H:%M:%f000Z','now','-1 hour'),
        strftime('%Y-%m-%dT%H:%M:%f000Z','now', $4 || ' seconds'))`,
      [crypto.randomUUID(), thread, gateway.userId, -7200 + n],
    );
  }

  for (let n = 1; n <= 60; n++) {
    const turnId = crypto.randomUUID();
    await query(`INSERT INTO bot_turns(id,bot_id,client_request_id,input,status) VALUES($1,$2,$3,$4,'completed')`, [
      turnId,
      bot,
      `history-${n}`,
      `Question ${n}`,
    ]);
    await query(
      `INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,text,created_at)
      VALUES($1,$2,$3,'answer',$4,$5,$6,strftime('%Y-%m-%dT%H:%M:%f000Z','now', $7 || ' seconds'))`,
      [
        crypto.randomUUID(),
        bot,
        turnId,
        n % 2 === 0 ? bot : "user",
        n % 2 === 0 ? "user" : bot,
        `Message ${n}`,
        -1800 + n,
      ],
    );
  }

  const routine = crypto.randomUUID();
  const turn = crypto.randomUUID();
  await query(
    `INSERT INTO bot_routines(id,bot_id,title,instructions,cron,schedule_text,hops,next_run_at,last_outcome)
    VALUES($1,$2,'Morning brief','Send a brief','30 8 * * 1-5','At 08:30',1,
      strftime('%Y-%m-%dT%H:%M:%f000Z','now','+1 day'),'Sent you a message')`,
    [routine, bot],
  );
  await query(
    `INSERT INTO bot_turns(id,bot_id,client_request_id,input,status,routine_id,routine_title)
    VALUES($1,$2,'morning-brief','Check lessons','completed',$3,'Morning brief')`,
    [turn, bot, routine],
  );
  await query(
    `INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,text)
    VALUES($1,$2,$3,'user:brief',$2,'user','Morning brief: lessons are ready')`,
    [crypto.randomUUID(), bot, turn],
  );

  return { bot, thread };
}

/** Reopen after gateway restart with a cursor saved before Slack confirmed the queued reply. */
export async function verifyMessengerPages(
  botId: string,
  previous: bots.BotConversation,
  page: (cursor: string, before?: bigint) => Promise<bots.BotConversation>,
) {
  const delta = await page(previous.cursor);
  expect(delta.delta).toBe(true);
  expect(delta.messages).toMatchObject([
    {
      senderId: botId,
      recipientId: "channel",
      text: "EXTERNAL ANSWER",
      messengerLabel: "Slack · Workspace · channel C123 · thread 1700.000001",
    },
  ]);
  const fresh = await page("");
  expect(fresh.messages.map((m) => m.text)).toEqual(["Reply inside canonical thread", "EXTERNAL ANSWER"]);
  const earlier = await page(fresh.cursor, fresh.historyBeforeSeq);
  expect([...earlier.messages, fresh.messages[0]!].map((m) => [m.text, m.messengerLabel])).toEqual([
    ["Mention root", "U123 · Slack · Workspace · channel C123 · thread 1700.000001"],
    ["Same author fragment", "U123 · Slack · Workspace · channel C123 · thread 1700.000001"],
    ["Reply inside canonical thread", "U456 · Slack · Workspace · channel C123 · thread 1700.000001"],
  ]);
}
