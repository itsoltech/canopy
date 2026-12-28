import { expect, test } from "bun:test";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import { ItemStatus, NoticeLevel, Provider, ui } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { PlayfulMode, playfulPreference } from "@canopy/client-state/playful";
import { messageRanges } from "@canopy/client-state/message-ranges";
import sharp from "sharp";
import { FeedBuilder } from "../../apps/web/src/lib/features/threads/feed.ts";
import { turnBody } from "../../apps/mobile/src/features/timeline/turn-plan.ts";
import { visibleTurns } from "../../apps/mobile/src/features/threads/thread-turns.ts";
import { eventually, startTestGateway, watchUntil } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { followThread } from "./support/thread-watch.ts";

function feed(builder: FeedBuilder, snapshot: ui.ThreadSnapshot, open: boolean) {
  return builder.build({
    entries: snapshot.items.flatMap((entry) =>
      entry.item
        ? [
            {
              ...entry,
              id: entry.item.itemId,
              item: entry.item,
              completedAt: entry.completedAt ? timestampMs(entry.completedAt) : undefined,
            },
          ]
        : [],
    ),
    turns: snapshot.turns,
    notices: snapshot.notices.flatMap((notice) =>
      notice.notice ? [{ ...notice, notice: notice.notice, at: notice.occurredAt }] : [],
    ),
    results: new Map(),
    steers: snapshot.steers,
    steering: [],
    working: true,
    inheritedEntries: [],
    inheritedTurns: [],
    historyOpen: false,
    openWork: new Set(open ? snapshot.turns.map((turn) => turn.id) : []),
  });
}

function assertInputFirst(builder: FeedBuilder, snapshot: ui.ThreadSnapshot, turnId: string) {
  for (const open of [false, true]) {
    const rows = feed(builder, snapshot, open);

    const inputs = rows.filter(
      (row) => row.kind === "timeline" && (row.row.kind === "input" || (row.row.kind === "item" && row.row.inputOf)),
    );

    expect(inputs).toHaveLength(1);
    expect(rows.indexOf(inputs[0]!)).toBeLessThan(rows.findIndex((row) => row.key === `work:${turnId}`));

    if (open) {
      const notice = rows.findIndex((row) => row.kind === "timeline" && row.row.kind === "notice");
      expect(notice).toBeGreaterThan(rows.indexOf(inputs[0]!));
    }
  }

  const turn = visibleTurns(snapshot).find((candidate) => candidate.id === turnId)!;
  expect(turn.messageText).toBe("Review these files");
  expect(turn.attachments.map((attachment) => attachment.name)).toEqual(["screenshot.png", "landing-copy-final.md"]);
  // Mobile renders this persisted TurnInput before turnBody, excluding the provider's echo.
  expect(
    turnBody(turn, snapshot.items, snapshot.notices).some(
      (row) => row.kind === "item" && !row.steer && row.node.item.content.case === "userMessage",
    ),
  ).toBe(false);
}

test.skipIf(!dockerAvailable).each([false, true])(
  "attachment input precedes work live and after reload (client id: %s)",
  async (clientId) => {
    const gateway = await startTestGateway();
    const abort = new AbortController();

    try {
      gateway.worker.holdTurns = true;
      const projectId = (await gateway.api.createProject({ name: "Input order" })).project!.id;

      const workspaceId = (
        await gateway.api.createWorkspace({ projectId, workerId: gateway.workerId, rootPath: "/repo/order" })
      ).workspace!.id;

      const threadId = (await gateway.api.createThread({ projectId, workspaceId, provider: Provider.CODEX })).thread!
        .id;

      await eventually(
        () => gateway.api.getThread({ threadId }),
        (reply) => reply.thread?.status === "idle",
      );
      const watching = await followThread(gateway.api.watchThread({ threadId }, { signal: abort.signal }), abort);

      const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#3366cc" } })
        .png()
        .toBuffer();

      const attachmentIds = [];

      for (const file of [
        { name: "screenshot.png", data: png },
        { name: "landing-copy-final.md", data: new TextEncoder().encode("# Landing copy") },
      ])
        attachmentIds.push((await gateway.api.uploadAttachment(file)).attachment!.id);

      const sent = await gateway.api.sendMessage({
        threadId,
        text: "Review these files",
        attachmentIds,
        clientRequestId: crypto.randomUUID(),
      });

      const turnId = sent.turn!.id;
      await watching.until((snapshot) =>
        snapshot.turns.some((turn) => turn.id === turnId && turn.status === "running"),
      );
      // The canonical message and both attachments reach clients before any provider output.
      expect(watching.state.turns.find((turn) => turn.id === turnId)?.attachments).toHaveLength(2);
      gateway.worker.emit(threadId, turnId, {
        case: "notice",
        value: { code: "connectors_applied", level: NoticeLevel.INFO, message: "Connector tools updated" },
      });
      gateway.worker.emit(threadId, turnId, {
        case: "itemCompleted",
        value: {
          item: {
            itemId: "commentary",
            status: ItemStatus.COMPLETED,
            content: { case: "agentMessage", value: { text: "I will review the files.", phase: "commentary" } },
          },
        },
      });
      await watching.until((snapshot) => snapshot.notices.some((notice) => notice.turnId === turnId));
      const builder = new FeedBuilder();
      assertInputFirst(builder, watching.state, turnId);
      const input = gateway.worker.started.get(turnId)!;
      gateway.worker.emit(threadId, turnId, {
        case: "itemCompleted",
        value: {
          item: {
            itemId: "input-echo",
            status: ItemStatus.COMPLETED,
            content: { case: "userMessage", value: { text: input.text, clientId: clientId ? turnId : "" } },
          },
        },
      });
      await watching.until((snapshot) => snapshot.items.some((entry) => entry.item?.itemId === "input-echo"));
      const echo = watching.state.items.find((entry) => entry.item?.itemId === "input-echo")!;
      // Audit sequence records actual arrival; it must not replace the persisted turn's input position.
      expect(echo.firstSeq).toBeGreaterThan(watching.state.notices.find((notice) => notice.turnId === turnId)!.seq);
      assertInputFirst(builder, watching.state, turnId);

      const steered = await gateway.api.sendMessage({
        threadId,
        text: "Check the headline too",
        delivery: ui.MessageDelivery.STEER,
        clientRequestId: crypto.randomUUID(),
      });

      const steerId = `user-${steered.steer!.id}`;
      await watching.until((snapshot) => snapshot.items.some((entry) => entry.item?.itemId === steerId));
      const rows = feed(builder, watching.state, true);
      expect(rows.findIndex((row) => row.key === `item:${steerId}`)).toBeGreaterThan(
        rows.findIndex((row) => row.key === "item:commentary"),
      );
      expect(
        turnBody(watching.state.turns[0]!, watching.state.items, watching.state.notices).find(
          (row) => row.key === `item:${steerId}`,
        ),
      ).toMatchObject({ steer: true });
      gateway.worker.finish(threadId, turnId);
      await watching.until((snapshot) =>
        snapshot.turns.some((turn) => turn.id === turnId && turn.status === "completed"),
      );
      assertInputFirst(builder, watching.state, turnId);
      await watching.close();
      const reloadedAbort = new AbortController();

      const reloaded = await followThread(
        gateway.api.watchThread({ threadId, sequence: true }, { signal: reloadedAbort.signal }),
        reloadedAbort,
      );

      try {
        assertInputFirst(new FeedBuilder(), reloaded.state, turnId);
      } finally {
        await reloaded.close();
      }
    } finally {
      abort.abort();
      await gateway.close();
    }
  },
  60000,
);

const orchestrate =
  "Lead the work. Delegate clearly scoped tasks to available subagents. Track progress and dependencies, resolve blockers, review each result, and integrate and verify the final work yourself.";

const ultrathink =
  "Before choosing a solution, examine assumptions, constraints, and dependencies. Compare viable approaches and their trade-offs. Look for counterexamples and failure modes that could change your decision.";

const swarm =
  "When it makes sense, split independent parts of this task among subagents or workers and run them in parallel.";

const zerg =
  "Start every independent subtask in parallel as soon as possible. Use as many subagents or workers as make sense within available resources and permissions. Keep dependent steps in order.";

const megacook =
  "Analyze the task in depth, check edge cases, verify the result, and polish the details without taking shortcuts.";

test("Playful mode marks turns and steers without exposing instructions in message text or provider echoes", async () => {
  const gateway = await startScriptedSqliteTestGateway();
  const { api, worker, workerId } = gateway;
  const abort = new AbortController();
  let preference: string = playfulPreference.defaultValue;
  const mode = new PlayfulMode(() => preference);

  try {
    worker.holdTurns = true;
    const projectId = (await api.createProject({ name: "Prompt delivery" })).project!.id;
    const workspaceId = (await api.createWorkspace({ projectId, workerId, rootPath: "/repo/test" })).workspace!.id;
    const initialMessage = "Debug this race 🍃 SwArM\t it. Swarm it!";

    const threadId = (
      await api.createThread({
        projectId,
        workspaceId,
        provider: Provider.CODEX,
        initialMessage,
        playfulMode: mode.enabled,
        clientRequestId: crypto.randomUUID(),
      })
    ).thread!.id;

    const live = await followThread(api.watchThread({ threadId }, { signal: abort.signal }), abort);
    await live.until((view) => view.turns[0]?.status === "running");
    const turnId = live.state.turns[0]!.id;
    const first = worker.started.get(turnId)!.text;
    expect(first).toBe(initialMessage + "\n\n[canopy] " + swarm);
    worker.emit(threadId, turnId, {
      case: "itemCompleted",
      value: {
        item: {
          itemId: "owner-input",
          status: ItemStatus.COMPLETED,
          content: { case: "userMessage", value: { text: first } },
        },
      },
    });

    const text = "Megacook, swarm it, ZERG IT! zerg it, megacook. Orchestrate, ORCHESTRATE. Think harder. Ultra-think!";

    const request = {
      threadId,
      text,
      delivery: ui.MessageDelivery.STEER,
      clientRequestId: crypto.randomUUID(),
      playfulMode: mode.enabled,
    };

    const { steer } = await api.sendMessage(request);
    expect(steer).toMatchObject({ text, inputText: text });
    const steered = await eventually(async () => worker.steered.get(steer!.id), Boolean);
    expect(steered).toBe(text + "\n\n[canopy] " + [orchestrate, ultrathink, zerg, megacook].join(" "));
    preference = "off";
    expect((await api.sendMessage(request)).steer?.id).toBe(steer!.id);

    const messages = (view: ui.ThreadSnapshot) =>
      view.items.flatMap(({ item }) => (item?.content.case === "userMessage" ? [item.content.value.text] : []));

    await live.until((view) => messages(view).length === 2);
    expect(messages(live.state)).toEqual([initialMessage, text]);
    expect(live.state.turns[0]).toMatchObject({
      messageText: initialMessage,
      inputText: initialMessage,
      playfulShortcuts: [
        { start: 19, end: 28, kind: "swarm", hint: swarm },
        { start: 30, end: 38, kind: "swarm", hint: swarm },
      ],
      platformNote: "",
    });
    await live.close();

    const off = "  swarm it\r\nzerg it, megacook. Orchestrate. ultrathink  ";

    const queued = await api.sendMessage({
      threadId,
      text: off,
      playfulMode: mode.enabled,
      clientRequestId: crypto.randomUUID(),
    });

    expect(queued.turn).toMatchObject({ messageText: off, inputText: off, playfulShortcuts: [] });
    worker.finish(threadId, turnId);
    const received = await eventually(async () => worker.started.get(queued.turn!.id), Boolean);
    expect(received?.text).toBe(off);

    const [update] = await watchUntil(api, threadId, (updates) => updates.length > 0);

    if (update?.change.case !== "snapshot") throw new Error("Missing thread snapshot");
    const snapshot = update.change.value;
    expect(messages(snapshot)).toEqual([initialMessage, text]);

    const highlighted = (message: ui.Turn | ui.Steer, body: string) =>
      messageRanges(body, message, message.playfulShortcuts).flatMap((range) =>
        "kind" in range ? [[body.slice(range.start, range.end), range.hint]] : [],
      );

    expect(snapshot.turns.map((turn) => highlighted(turn, turn.messageText))).toEqual([
      [
        ["SwArM\t it", swarm],
        ["Swarm it", swarm],
      ],
      [],
    ]);
    const delivered = snapshot.steers.find((entry) => entry.id === steer!.id)!;
    expect(highlighted(delivered, delivered.text)).toEqual([
      ["Megacook", megacook],
      ["swarm it", zerg],
      ["ZERG IT", zerg],
      ["Orchestrate", orchestrate],
      ["Think harder", ultrathink],
    ]);
    worker.finish(threadId, queued.turn!.id);
  } finally {
    abort.abort();
    await gateway.close();
  }
}, 30_000);
