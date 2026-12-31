import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Provider } from "@canopy/contracts";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { botContexts } from "./fixtures/bot-probe.ts";
import { fakeConnector } from "./support/connector.ts";
import { harnessBots, type HarnessBots } from "./support/harness-bots.ts";

const History = Schema.Array(Schema.Struct({ role: Schema.String, text: Schema.String }));

describe("connector access changes preserve bot conversation history", () => {
  let f: HarnessBots;
  const connector = fakeConnector({ call: (_name, args) => args });

  beforeAll(async () => {
    f = await harnessBots();
  }, 30_000);
  afterAll(async () => {
    await connector.close();
    await f?.close();
  });

  const sessions = (id: string) => f.records().filter((r) => r.event === "turn" && r.home.includes(`/bots/${id}/`));

  async function probe(id: string) {
    await f.send(id, "PROBE_CONTEXT Continue this conversation");
    const conversation = await f.settled(id);
    expect(conversation.bot!.id).toBe(id);
    expect(conversation.messages.at(-1)?.text).toBe("FIXTURE_OK");
    const context = botContexts(join(f.dir, "bots.jsonl.context")).at(-1)!;
    expect(context).toBeDefined();

    return { conversation, context, session: sessions(id).at(-1)!.session };
  }

  async function access(id: string, allBots: boolean, botIds: string[] = []) {
    const account = (await f.gw.api.listConnectors({})).accounts.find((a) => a.id === id)!;
    await f.gw.api.setConnectorAccess({ accountId: id, expectedRevision: account.revision, allBots, botIds });
  }

  function rebuilt(prompt: string) {
    const json = prompt.match(/^Conversation history from Canopy[^\n]*:\n([^\n]+)\n\nCurrent input:\n/m)?.[1];
    expect(json).toBeDefined();

    return Schema.decodeSync(Schema.fromJsonString(History))(json!);
  }

  function expectHistory(prompt: string, prior: Awaited<ReturnType<HarnessBots["read"]>>) {
    const expected = prior.messages.map((m) => ({
      role: m.senderId === prior.bot!.id ? "assistant" : "user",
      text: m.text,
    }));

    const history = rebuilt(prompt);
    expect(history.slice(0, expected.length)).toEqual(expected);

    return history;
  }

  test("resumes after a connector grant and rebuilds when access to a used tool is lost", async () => {
    const bot = await f.add(Provider.CLAUDE);
    await f.send(bot.id, "Remember the earliest user message");
    const first = await f.settled(bot.id);
    expect(first.messages.at(-1)?.text).toBe("FIXTURE_OK");
    const initialSession = sessions(bot.id).at(-1)!.session;

    // More than 60 prior messages protect the normal-turn history contract without 60 CLI launches.
    await f.gw.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            const turns = yield* sql<{
              id: string;
            }>`SELECT id FROM bot_turns WHERE bot_id=${bot.id} AND status='completed'`;

            for (const turn of turns) {
              for (let n = 1; n <= 64; n++) {
                yield* sql`INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,text)
                  VALUES(${crypto.randomUUID()},${bot.id},${turn.id},${`history:${n}`},${n % 2 === 0 ? bot.id : "user"},${bot.id},${`Earlier message ${n}`})`;
              }
            }
          }),
        ),
      ),
    );
    const prior = (await f.read(bot.id)).messages;
    expect(prior).toHaveLength(66);
    const same = await probe(bot.id);
    expect(same.session).toBe(initialSession);
    expect(same.context.prompt).not.toContain("Conversation history from Canopy");

    const account = (
      await f.gw.api.saveConnectorAccount({
        connectorType: "custom",
        name: "Refresh CLAUDE",
        url: connector.url,
        token: connector.secret,
      })
    ).account!;

    const readMarker = `${account.namespace}__read_marker`;
    const names = (await f.gw.api.testConnector({ accountId: account.id })).tools.map((t) => t.name);
    expect(names).toHaveLength(2);

    for (const name of names) expect(same.context.names).not.toContain(name);

    await access(account.id, true);
    const added = await probe(bot.id);
    expect(added.session).toBe(initialSession);
    expect(added.context.prompt).not.toContain("Conversation history from Canopy");
    expect(added.context.names).toEqual(expect.arrayContaining(names));
    expect(added.context.instructions.split("\n").find((line) => line.startsWith("Now available"))).toContain(
      readMarker,
    );
    expect(added.conversation.messages.slice(0, prior.length)).toEqual(prior);

    await access(account.id, false);
    const revoked = await probe(bot.id);
    expect(revoked.session).toBe(added.session);

    for (const name of names) expect(revoked.context.names).not.toContain(name);
    expect(revoked.context.instructions.split("\n").find((line) => line.startsWith("No longer available"))).toContain(
      readMarker,
    );

    await access(account.id, false, [bot.id]);
    const granted = await probe(bot.id);
    expect(granted.session).toBe(revoked.session);
    expect(granted.context.names).toEqual(expect.arrayContaining(names));

    const marker = "read-before-revocation-CLAUDE";
    await f.tool(bot.id, readMarker, { marker });
    const read = await f.settled(bot.id);
    expect(read.messages.at(-1)?.text).toStartWith("TOOL_RESULT:");
    expect(read.messages.at(-1)?.text).toContain(marker);
    expect(connector.calls.at(-1)).toEqual({ name: "read_marker", args: { marker } });
    expect(sessions(bot.id).at(-1)?.session).toBe(granted.session);

    await f.gw.api.deleteConnectorAccount({ accountId: account.id });
    const removed = await probe(bot.id);
    expect(removed.session).not.toBe(granted.session);

    for (const name of names) expect(removed.context.names).not.toContain(name);
    const history = expectHistory(removed.context.prompt, read);
    expect(history[0]).toEqual({ role: "user", text: "Remember the earliest user message" });
    expect(history[1]).toEqual({ role: "assistant", text: "FIXTURE_OK" });
    expect(JSON.stringify(botContexts(join(f.dir, "bots.jsonl.context")))).not.toContain(connector.secret);
  }, 30_000);
});
