import { expect, test } from "bun:test";
import { packedBotTools, readCommand, type StoredCommand } from "@canopy/db/stored-command";
import { Provider } from "@canopy/contracts";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { botContexts } from "./fixtures/bot-probe.ts";
import { eventually } from "./support/gateway.ts";
import { harnessBotsFor } from "./support/harness-bots.ts";
import { telegramMessengerFixture, telegramToken } from "./support/telegram-messenger.ts";

test("a vault decision resumes the private provider session with only vault reads and stays out of Telegram", async () => {
  const telegram = telegramMessengerFixture();
  let now = Date.now() + 60_000;
  const f = await harnessBotsFor("sqlite", { messengerTransport: telegram.transport, botClock: () => new Date(now) });

  try {
    const { api, core } = f.gw;
    const { id: botId } = await f.add(Provider.CODEX, f.workerId, "full_access");

    const account = (
      await api.saveMessengerAccount({ name: "Telegram", provider: "telegram", botToken: telegramToken })
    ).account!;

    await api.saveBotMessengerRoute({
      route: {
        botId,
        accountId: account.id,
        directMessages: true,
        mentions: false,
        userIds: ["42"],
        delivery: "reply",
      },
    });

    const sessions = () =>
      f
        .records()
        .filter((r) => r.event === "turn" && r.home.includes(`/bots/${botId}/`))
        .map((r) => r.session);

    await f.send(botId, "Remember the earlier report");
    expect((await f.settled(botId)).messages.at(-1)?.text).toBe("FIXTURE_OK");
    const [session] = sessions();

    if (!session) throw new Error("Missing provider session");
    await f.tool(botId, "request_vault_access", {
      origin: "https://hotel.example",
      fields: ["username", "password"],
      operation: "login",
      purpose: "Check stay",
    });
    const requestId = (await f.settled(botId)).messages.find((m) => m.vaultRequestId)?.vaultRequestId;

    if (!requestId) throw new Error("Missing access request");
    await api.updatePersonalVault({ botId, requestId, action: "decline" });
    expect((await f.settled(botId)).messages.at(-1)?.text).toBe("FIXTURE_OK");

    const [command] = await f.query<StoredCommand>(
      `SELECT c.payload, ${packedBotTools("c.id")} AS tool_payload FROM worker_commands c
      JOIN bot_harness_turns h ON h.command_id=c.id JOIN bot_turns t ON t.id=h.turn_id
      WHERE t.bot_id=$1 AND t.client_request_id=$2`,
      [botId, "vault:" + requestId],
    );

    const kind = readCommand(command!).kind;

    if (kind.case !== "runBotTurn") throw new Error("Missing vault continuation");
    expect(kind.value.tools.map((t) => t.name).sort()).toEqual(["list_vault_grants", "read_site_stats"]);
    expect(kind.value.input).toContain(requestId);
    expect(kind.value.input).toContain("declined");
    expect(kind.value.sharedSession?.sourceScopedContext).toBe(true);
    await f.send(botId, "PROBE_CONTEXT Continue the report");
    expect((await f.settled(botId)).messages.at(-1)?.text).toBe("FIXTURE_OK");
    expect(sessions()).toEqual([session, session, session, session]);
    const context = () => botContexts(join(f.dir, "bots.jsonl.context")).at(-1)!;
    expect(context().names).toContain("request_vault_access");
    core.messengers.start();
    const incoming = telegram.emit({ chat: 42, from: 42, text: "PROBE_CONTEXT Check channel" });
    expect(await eventually(async () => telegram.acknowledged(incoming.updateId), Boolean)).toBe(true);
    now += 4000;
    await core.messengers.tick();
    expect(
      await eventually(
        async () => telegram.sent.length,
        (n) => n === 1,
      ),
    ).toBe(1);
    expect(sessions()).toHaveLength(5);
    expect(sessions().at(-1)).not.toBe(session);
    expect(context().prompt).toContain("Check channel");
    expect(context().prompt).not.toContain("Vault request " + requestId);
    expect(context().names).not.toContain("list_vault_grants");
  } finally {
    await f.close();
    await telegram.close();
  }
}, 30_000);

test.each([Provider.CODEX, Provider.CLAUDE, Provider.GROK])(
  "provider %s stops automatic vault resumption before replacing a missing session",
  async (provider) => {
    const f = await harnessBotsFor("sqlite");

    try {
      const { id: botId } = await f.add(provider);
      await f.tool(botId, "request_vault_access", {
        origin: "https://hotel.example",
        fields: ["username", "password"],
        operation: "login",
        purpose: "Check stay",
      });
      const requestId = (await f.settled(botId)).messages.find((m) => m.vaultRequestId)?.vaultRequestId;

      if (!requestId) throw new Error("Missing access request");
      const turns = () => f.records().filter((r) => r.event === "turn" && r.home.includes(`/bots/${botId}/`));
      const [session] = turns();

      if (!session) throw new Error("Missing provider session");

      if (provider === Provider.CLAUDE) {
        const paths = Array.from(new Bun.Glob(`projects/*/${session.session}.jsonl`).scanSync(session.home));
        expect(paths).toHaveLength(1);
        rmSync(join(session.home, paths[0]!));
      } else {
        const dir = provider === Provider.CODEX ? join(session.home, "sessions") : session.home;
        rmSync(join(dir, session.session + ".json"));
      }

      const state = await f.gw.api.updatePersonalVault({ botId, requestId, action: "decline" });
      expect(state.request?.status).toBe("declined");
      const chat = await f.settled(botId);
      expect(chat.working).toBe(false);
      expect(chat.messages.at(-1)?.text).toContain("couldn’t resume its session");
      expect(turns()).toHaveLength(1);
      await f.send(botId, "PROBE_CONTEXT Continue from the chat history");
      expect((await f.settled(botId)).messages.at(-1)?.text).toBe("FIXTURE_OK");
      expect(turns()).toHaveLength(2);
      expect(botContexts(join(f.dir, "bots.jsonl.context")).at(-1)?.prompt).toContain("The owner declined.");
    } finally {
      await f.close();
    }
  },
  30_000,
);
