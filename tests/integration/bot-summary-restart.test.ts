import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { Provider } from "@canopy/contracts";
import { SqlClient } from "effect/sql";
import { tempDirs } from "@canopy/testing";
import { openScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually, failure } from "./support/gateway.ts";

const tempDir = tempDirs();

test("gateway shutdown abandons partial summaries and the same request can read the original history after restart", async () => {
  const file = join(tempDir("canopy-summary-restart-"), "gateway.sqlite");
  const key = randomBytes(32);

  const options = {
    worker: { hello: { capabilities: ["generate_text", "cancel_text_generation_v1"] } },
    botModel: async () => ({ text: "Recorded.", calls: [] }),
  };

  let gw = await openScriptedSqliteTestGateway(file, key, options);

  try {
    const { bot } = await gw.api.createBot({
      clientRequestId: crypto.randomUUID(),
      configuration: {
        name: "Summary restart",
        shape: "round",
        color: "#224488",
        provider: Provider.CODEX,
        providerInstance: "native",
        model: "gpt-5.5",
        workerId: gw.workerId,
      },
    });

    const req = { botId: bot!.id, requestId: crypto.randomUUID() };
    const source = `Decision ${"😀🌿".repeat(4_000)} next week.`;

    const { turnId } = await gw.api.sendBotMessage({
      botId: req.botId,
      text: source,
      clientRequestId: crypto.randomUUID(),
    });

    const read = () => gw.core.bots.run((s) => s.conversation(gw.userId, req.botId));

    const settled = await eventually(read, (r) => r.messages.some((m) => m.text === "Recorded."));
    expect(settled.messages.map((m) => m.text)).toEqual([source, "Recorded."]);
    // Past applied steers belong to this turn. Cross the 32-message reset page boundary.
    const extra = Array.from({ length: 31 }, (_, i) => ({ id: crypto.randomUUID(), text: `Prior steer [${i}]` }));
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`INSERT INTO bot_messages
        (id,bot_id,turn_id,message_key,sender_id,recipient_id,text)
        SELECT value->>'id',${req.botId},${turnId},'steer:'||(value->>'id'),'user',${req.botId},value->>'text'
        FROM json_each(${JSON.stringify(extra)})`,
      ),
    );
    const old = await read();

    const held = Promise.withResolvers<string>();
    let chunks = 0;
    gw.worker.handlers.set("generateText", (_, reply, id) => {
      if (++chunks === 1) reply(true, { generatedText: "Partial summary" });
      else held.resolve(id!);
    });
    const pending = failure(gw.api.summarizeBotConversation(req));
    const id = await Promise.race([held.promise, pending.then((reason) => Promise.reject(new Error(reason)))]);

    await gw.core.bots.stop();
    expect(await pending).toContain("[canceled]");
    expect(
      await eventually(
        async () => gw.worker.commands.some((k) => k.case === "cancelTextGeneration" && k.value.commandId === id),
        Boolean,
      ),
    ).toBe(true);
    expect((await read()).messages).toEqual(old.messages);
    const previous = gw;

    await gw.close();
    gw = await openScriptedSqliteTestGateway(file, key, options, previous);
    const prompts: string[] = [];
    let emptyReply = true;
    gw.worker.handlers.set("generateText", (input, reply) => {
      if (!("prompt" in input)) throw new Error("expected GenerateText");
      prompts.push(input.prompt);
      reply(true, { generatedText: emptyReply && prompts.length === 2 ? " " : "Complete summary" });
    });
    expect(await failure(gw.api.summarizeBotConversation(req))).toContain("empty or oversized summary");
    expect((await read()).messages).toEqual(old.messages);
    emptyReply = false;
    prompts.length = 0;
    expect((await gw.api.summarizeBotConversation(req)).summary).toBe("Complete summary");
    expect(prompts[0]).toContain("Decision");
    expect(prompts.join("")).toContain("next week.");
    expect(prompts.join("")).not.toContain("Partial summary");
    expect(Array.from(prompts.join("").matchAll(/Prior steer \[\d+\]/g), (match) => match[0])).toEqual(
      extra.map((m) => m.text),
    );
    expect(prompts.join("").match(/😀/gu)).toHaveLength(4_000);
    expect(prompts.join("").match(/🌿/gu)).toHaveLength(4_000);
    expect((await read()).messages.map((m) => m.text)).toEqual(["Complete summary"]);
  } finally {
    await gw.close();
  }
}, 30_000);
