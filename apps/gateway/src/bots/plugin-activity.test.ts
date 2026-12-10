import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { toJson } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { tempDir } from "@canopy/testing";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { createSqliteSchema } from "../../../../packages/db/src/sqlite-schema/index.ts";
import { botActivityCandidates, botActivityDetails } from "./plugin-activity.ts";

test("plugin activity returns only finished private bot replies when text is requested", async () => {
  const file = join(tempDir("canopy-plugin-bot-activity-"), "gateway.sqlite");
  const owner = crypto.randomUUID();
  const other = crypto.randomUUID();
  const bot = crypto.randomUUID();
  const otherBot = crypto.randomUUID();
  const movedBot = crypto.randomUUID();
  const account = crypto.randomUUID();
  const route = crypto.randomUUID();
  const channel = crypto.randomUUID();
  const completed = crypto.randomUUID();
  const active = crypto.randomUUID();
  const shared = crypto.randomUUID();
  const older = crypto.randomUUID();
  const reset = crypto.randomUUID();
  const interrupted = crypto.randomUUID();
  const queued = crypto.randomUUID();
  const ownerMessage = crypto.randomUUID();
  const queuedMessage = crypto.randomUUID();
  const botMessage = crypto.randomUUID();
  const stamp = "2026-01-02T03:04:05.123456Z";
  const reply = "🙂".repeat(1024);

  const calls = [
    { turn: active, name: "running", stored: "running", status: "running" },
    { turn: completed, name: "completed", stored: "completed", status: "completed" },
    { turn: completed, name: "failed", stored: "completed", status: "failed" },
    { turn: completed, name: "cancelled", stored: "interrupted", status: "cancelled" },
    { turn: older, name: "older", stored: "completed", status: "completed" },
    { turn: shared, name: "shared", stored: "completed", status: "completed" },
  ].map((call) => ({ ...call, id: crypto.randomUUID() }));

  const inputTokens = "9007199254740993";

  {
    using db = new Database(file, { create: true });
    createSqliteSchema(db);
    db.query(
      "INSERT INTO users(id,email,display_name,role) VALUES(?, 'owner@test', 'Owner','user'),(?, 'other@test', 'Other','user')",
    ).run(owner, other);

    const insertBot =
      db.query(`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance,moved_to)
      VALUES(?,?,?,'{"name":"Briefing","projectScope":{"allProjects":true}}','codex','native',?)`);

    insertBot.run(bot, owner, "new", null);
    insertBot.run(otherBot, other, "other", null);
    insertBot.run(movedBot, owner, "moved", crypto.randomUUID());
    db.query(
      "INSERT INTO messenger_accounts(id,owner_user_id,name,external_id,credentials) VALUES(?,?,'Slack','workspace',x'')",
    ).run(account, owner);
    db.query("INSERT INTO bot_channel_routes(id,owner_user_id,bot_id,account_id) VALUES(?,?,?,?)").run(
      route,
      owner,
      bot,
      account,
    );
    db.query(
      "INSERT INTO bot_channel_conversations(id,route_id,channel_id,thread_id,open_until) VALUES(?,?,'room','thread',?)",
    ).run(channel, route, stamp);

    const insertTurn =
      db.query(`INSERT INTO bot_turns(id,bot_id,input,client_request_id,status,created_at,finished_at,lease_until,conversation_id)
      VALUES(?,?,'Raw input',?,?,?,?,?,?)`);

    const priorStamp = "2026-01-01T03:04:05.123456Z";
    insertTurn.run(older, bot, "older", "completed", priorStamp, priorStamp, null, null);
    insertTurn.run(reset, bot, "reset", "completed", priorStamp, priorStamp, null, null);
    insertTurn.run(completed, bot, "completed", "completed", stamp, stamp, null, null);
    insertTurn.run(interrupted, bot, "interrupted", "interrupted", stamp, stamp, null, null);
    insertTurn.run(queued, bot, "queued", "queued", stamp, null, null, null);
    insertTurn.run(
      active,
      bot,
      "active",
      "running",
      "2026-01-02T03:04:06.000000Z",
      null,
      "2099-01-02T03:04:05.000000Z",
      null,
    );
    insertTurn.run(shared, bot, "shared", "completed", "2026-01-03T03:04:05.000000Z", null, null, channel);

    const insertMessage =
      db.query(`INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,text,created_at)
      VALUES(?, ?, ?, ?, ?, ?, ?, ?)`);

    insertMessage.run(crypto.randomUUID(), bot, older, "input", "user", bot, "Raw prior input", priorStamp);
    insertMessage.run(crypto.randomUUID(), bot, older, "answer", bot, "user", "Raw prior answer", priorStamp);
    insertMessage.run(crypto.randomUUID(), bot, reset, "summary", bot, "user", "Raw summary", priorStamp);
    db.query("UPDATE bots SET history_generation=? WHERE id=?").run(reset, bot);

    insertMessage.run(crypto.randomUUID(), bot, completed, "input", "user", bot, "Raw input", stamp);
    insertMessage.run(botMessage, bot, completed, "answer", bot, "user", reply + " more", stamp);
    insertMessage.run(crypto.randomUUID(), bot, completed, "user:tool", bot, "user", "Raw tool message", stamp);
    insertMessage.run(crypto.randomUUID(), bot, interrupted, "input", "user", bot, "Raw interrupted input", stamp);
    insertMessage.run(crypto.randomUUID(), bot, interrupted, "answer", bot, "user", "Raw partial answer", stamp);
    insertMessage.run(ownerMessage, bot, active, "input", "user", bot, "Raw active input", stamp);
    insertMessage.run(queuedMessage, bot, queued, "input", "user", bot, "Raw queued input", stamp);
    // Both envelopes look private in isolation. Their shared turn determines the audience.
    insertMessage.run(crypto.randomUUID(), bot, shared, "input", "user", bot, "Raw shared input", stamp);
    insertMessage.run(crypto.randomUUID(), bot, shared, "answer", bot, "user", "Raw shared answer", stamp);

    const insertCall = db.query(`INSERT INTO bot_tool_calls(id,turn_id,call_key,tool,arguments,status,result)
      VALUES(?,?,?,?,'{"private":"Raw arguments"}',?,?)`);

    for (const { id, name, status, stored, turn } of calls) {
      insertCall.run(
        id,
        turn,
        name,
        JSON.stringify({ name, description: "Raw description" }),
        stored,
        status === "failed" ? '{"error":"Raw error"}' : '{"private":"Raw result"}',
      );
    }

    const insertUsage =
      db.query(`INSERT INTO usage_counters(owner_user_id,subject_id,bot_id,bot_turn_id,provider,model,counter_id,first_bucket,totals)
      VALUES(?,?,?,?,'codex','known',?,?,?)`);

    insertUsage.run(
      owner,
      `bot:${bot}`,
      bot,
      completed,
      completed,
      stamp,
      JSON.stringify({
        inputTokens,
        outputTokens: "3",
        cachedInputTokens: "2",
      }),
    );
    insertUsage.run(owner, `bot:${bot}`, bot, shared, shared, stamp, '{"inputTokens":"77"}');
  }

  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) => {
      const fields = new Set(["tools", "usage", "messages"]);

      return Effect.gen(function* () {
        const [row, ...others] = yield* botActivityCandidates(sql, owner, { kind: "gateway" }, 17);
        expect(others).toEqual([]);

        if (!row) throw new Error("Missing owner bot");

        const actor = yield* botActivityDetails(sql, owner, row.actor, fields);
        expect(actor).toMatchObject({
          kind: "bot",
          id: bot,
          name: "Briefing",
          state: "working",
          usage: { inputTokens: BigInt(inputTokens), outputTokens: 3n, cachedInputTokens: 2n },
          messages: [
            { id: queuedMessage, role: "user", createdAt: stamp },
            { id: ownerMessage, role: "user", createdAt: stamp },
          ],
        });
        expect(actor.tools[0]?.status).toBe("running");
        expect(
          actor.tools
            .map(({ id, name, status }) => ({ id, name, status }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        ).toEqual(
          calls
            .slice(0, 4)
            .map(({ id, name, status }) => ({ id, name, status }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
        const metadata = JSON.stringify(toJson(ui.PluginActivityActorSchema, actor));
        expect(metadata).not.toContain("Raw");
        expect(metadata).not.toContain('"text"');
        expect(metadata).not.toContain('"textTruncated"');
        expect(yield* botActivityCandidates(sql, owner, { kind: "current", botId: otherBot }, 1)).toEqual([]);
        expect(yield* botActivityCandidates(sql, owner, { kind: "project" }, 17)).toEqual([]);
        const [summary] = yield* botActivityCandidates(sql, owner, { kind: "current", botId: bot }, 1);
        expect(summary?.actor).toMatchObject({ id: bot, tools: [], messages: [] });
        expect(summary?.actor.usage).toBeUndefined();

        if (!summary) throw new Error("Missing current bot");

        const withText = yield* botActivityDetails(sql, owner, summary.actor, new Set(["messageText"]));
        expect(withText.messages).toMatchObject([
          { id: botMessage, role: "bot", createdAt: stamp, text: reply, textTruncated: true },
        ]);
        expect(JSON.stringify(toJson(ui.PluginActivityActorSchema, withText))).not.toContain("Raw");
      });
    }).pipe(Effect.provide(sqliteLayer(file))),
  );
});
