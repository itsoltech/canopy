import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { BOT_PROJECT_ROOMS_CAPABILITY } from "@canopy/domain/release/protocol";
import { Provider } from "@canopy/contracts";
import { botContexts } from "./fixtures/bot-probe.ts";
import { eventually } from "./support/gateway.ts";
import { harnessBotsFor } from "./support/harness-bots.ts";

describe("project room context at the native bot provider boundary", () => {
  let f: Awaited<ReturnType<typeof harnessBotsFor>>;
  let project: string;
  beforeAll(async () => {
    f = await harnessBotsFor("sqlite");
    project = (await f.gw.api.createProject({ name: "Room isolation" })).project!.id;
  }, 30_000);
  afterAll(async () => {
    await f?.close();
  });

  async function room(bot: string, name: string) {
    return (
      await f.gw.api.createBotRoom({
        projectId: project,
        name,
        memberBotIds: [bot],
        clientRequestId: crypto.randomUUID(),
      })
    ).room!;
  }

  async function request(target: { id: string; epoch: number }, bot: string, text: string) {
    const reply = await f.gw.api.postBotRoomMessage({
      roomId: target.id,
      expectedEpoch: target.epoch,
      clientRequestId: crypto.randomUUID(),
      mode: "opinions",
      recipientBotIds: [bot],
      text,
    });

    const id = reply.entries.find((e) => e.text === text)!.discussionId;

    const final = await eventually(
      () => f.gw.api.getBotRoom({ roomId: target.id }),
      (v) =>
        v.assignments.some((a) => a.discussionId === id && ["failed", "cancelled", "completed"].includes(a.status)),
      12000,
    );

    expect(final.assignments.find((a) => a.discussionId === id)).toMatchObject({ status: "completed" });
    expect(final.entries.find((e) => e.discussionId === id && e.authorBotId === bot)?.text).toBe("FIXTURE_OK");

    return botContexts(join(f.dir, "bots.jsonl.context")).at(-1)!;
  }

  for (const provider of [Provider.CLAUDE, Provider.CODEX, Provider.GROK]) {
    test(`${Provider[provider]} isolates room, DM and sibling room and continues only a published room prefix`, async () => {
      const bot = await f.add(provider);

      const a = await room(bot.id, "Release"),
        b = await room(bot.id, "QA");

      const privateText = "PrivateDM-" + crypto.randomUUID(),
        marker = "FirstRoom-" + crypto.randomUUID();

      await f.send(bot.id, privateText);
      const dm = await f.settled(bot.id);
      expect(dm.messages.at(-1)?.text).toBe("FIXTURE_OK");
      const sessions = () => f.records().filter((r) => r.event === "turn" && r.home.includes("/bots/" + bot.id + "/"));
      const privateSession = sessions().at(-1)!;
      const first = await request(a, bot.id, marker + " PROBE_CONTEXT");
      const firstSession = sessions().at(-1)!;
      expect(first.prompt).toContain(marker);
      expect(first.prompt + first.instructions).not.toContain(privateText);
      expect(first.names).toContain("read_room_history");
      expect(first.names).not.toContain("read_bot_operation");
      expect(firstSession.home).not.toBe(privateSession.home);
      expect(firstSession.session).not.toBe(privateSession.session);
      const second = await request(a, bot.id, "PROBE_CONTEXT follow-up");
      expect(second.prompt).toContain("Published room entries since the last admitted question");
      expect(sessions().at(-1)?.session).toBe(firstSession.session);
      const sibling = await request(b, bot.id, "PROBE_CONTEXT sibling");
      expect(sibling.prompt).not.toContain(marker);
      expect(sessions().at(-1)?.home).not.toBe(firstSession.home);
      const privateAfter = await f.read(bot.id);
      expect(privateAfter.messages.map((m) => m.id)).toEqual(dm.messages.map((m) => m.id));
    }, 45_000);
  }

  test("a stopped Codex assignment cannot become the native parent of the next room turn", async () => {
    const bot = await f.add(Provider.CODEX);
    const target = await room(bot.id, "Release engineering");
    await request(target, bot.id, "PROBE_CONTEXT starting point");
    const turns = () => f.records().filter((r) => r.event === "turn" && r.home.includes("/bots/" + bot.id + "/"));
    const first = turns().at(-1)!;
    const label = "cancel-" + crypto.randomUUID();

    try {
      const waiting = await f.gw.api.postBotRoomMessage({
        roomId: target.id,
        expectedEpoch: target.epoch,
        mode: "opinions",
        recipientBotIds: [bot.id],
        text: "HOLD:" + label,
        clientRequestId: crypto.randomUUID(),
      });

      const assignment = waiting.assignments.find(
        (a) => a.discussionId === waiting.entries.find((e) => e.text === "HOLD:" + label)?.discussionId,
      )!;

      const active = await eventually(
        async () => turns(),
        (xs) => xs.length === 2,
        8000,
      );

      expect(active.map((r) => r.session)).toEqual([first.session, first.session]);

      const stopped = await f.gw.api.controlBotRoom({
        roomId: target.id,
        expectedEpoch: target.epoch,
        discussionId: assignment.discussionId,
        assignmentId: assignment.id,
        action: "stop_assignment",
        clientRequestId: crypto.randomUUID(),
      });

      expect(stopped.assignments.find((a) => a.id === assignment.id)?.status).toBe("cancelled");
      await f.release(label);
      const next = await request(target, bot.id, "PROBE_CONTEXT after stop");
      expect(next.prompt).toContain("Conversation history from Canopy");
      expect(turns().at(-1)?.session).not.toBe(first.session);
    } finally {
      await f.release(label);
    }
  }, 30_000);

  test("a pinned legacy worker cannot receive a room assignment through the private bot fallback", async () => {
    const bot = await f.add(Provider.CLAUDE);
    const target = await room(bot.id, "Compatibility");
    const caps = f.gw.core.link.connections.get(f.workerId)!.hello.capabilities;
    await f.disconnect();
    await f.reconnect(
      f.gw.grpcUrl,
      caps.filter((c) => c !== BOT_PROJECT_ROOMS_CAPABILITY),
    );

    try {
      const text = "No private delivery " + crypto.randomUUID();

      const request = await f.gw.api.postBotRoomMessage({
        roomId: target.id,
        expectedEpoch: target.epoch,
        mode: "opinions",
        recipientBotIds: [bot.id],
        text,
        clientRequestId: crypto.randomUUID(),
      });

      const job = request.assignments[0]!;

      const end = await eventually(
        () => f.gw.api.getBotRoom({ roomId: target.id }),
        (v) => v.assignments.find((a) => a.id === job.id)?.status === "failed",
        8000,
      );

      expect(end.assignments.find((a) => a.id === job.id)?.detail).toContain("project room support");
      expect(
        f
          .inputs()
          .flatMap((i) => i.parts.map((p) => p.text))
          .some((p) => p?.includes(text)),
      ).toBe(false);
      expect((await f.read(bot.id)).messages).toHaveLength(0);
    } finally {
      await f.disconnect();
      await f.reconnect();
    }
  }, 20_000);
});
