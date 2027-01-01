import { expect, test } from "bun:test";
import { create, isMessage, toBinary } from "@bufbuild/protobuf";
import { ItemStatus, Provider, RewindThreadSchema, ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { GatewayStore } from "@canopy/gateway/store";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

async function setup(gw: ScriptedTestGateway) {
  const projectId = (await gw.api.createProject({ name: "Search" })).project!.id;

  const workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo/search" }))
    .workspace!.id;

  const threadId = (await gw.api.createThread({ projectId, workspaceId, provider: Provider.CODEX, title: "Delivery" }))
    .thread!.id;

  async function send(text: string) {
    return (await gw.api.sendMessage({ threadId, text, clientRequestId: Bun.randomUUIDv7() })).turn!.id;
  }

  async function waitFor(id: string, status: string) {
    const turn = await eventually(
      () => gw.runtime.runPromise(GatewayStore.use((s) => s.snapshot(threadId))),
      (s) => s.turns.some((t) => t.id === id && t.status === status),
    );

    expect(turn.turns.find((t) => t.id === id)?.status).toBe(status);
  }

  return { projectId, threadId, send, waitFor };
}

test("project search pages only the owner's visible messages and rechecks archive and deletion", async () => {
  const gw = await startScriptedSqliteTestGateway();

  try {
    gw.worker.holdTurns = true;
    const { projectId, threadId, send, waitFor } = await setup(gw);
    const boundary = "📦".repeat(256);
    const turnId = await send("Zażółć gęślą jaźń. Ustalmy 90 sekund. " + boundary);
    await waitFor(turnId, "running");
    gw.worker.emit(threadId, turnId, {
      case: "itemCompleted",
      value: {
        item: {
          itemId: "private",
          status: ItemStatus.COMPLETED,
          content: { case: "reasoning", value: { text: "Private 90 sekund" } },
        },
      },
    });

    const { steer } = await gw.api.sendMessage({
      threadId,
      text: "Zmień też próbę.",
      delivery: ui.MessageDelivery.STEER,
      clientRequestId: Bun.randomUUIDv7(),
    });

    expect(steer).toBeDefined();
    gw.worker.finish(threadId, turnId, "A".repeat(30000) + " Czekamy 90 SEKUND przed ponowieniem.");
    await waitFor(turnId, "completed");

    const find = (query: string) => gw.api.searchProjectMessages({ projectId, query });
    expect((await find("ZMIEŃ")).matches).toMatchObject([{ itemId: `user-${steer!.id}`, turnId, agent: false }]);
    expect((await find("ZAŻÓŁĆ")).matches).toMatchObject([
      { match: "Zażółć", threadId, turnId, itemId: "", agent: false },
    ]);
    expect((await find(boundary)).matches).toMatchObject([{ turnId, match: boundary }]);
    expect(await failure(find(boundary + "a"))).toContain("search phrase");
    expect((await find("Private")).matches).toHaveLength(0);
    expect((await find("%_")).matches).toHaveLength(0);

    const filter = { projectId, query: "90 sekund", limit: 1 };
    const first = await gw.api.searchProjectMessages(filter);
    expect(first.matches).toMatchObject([
      {
        threadId,
        threadTitle: "Delivery",
        turnId,
        itemId: `msg-${turnId}`,
        match: "90 SEKUND",
        agent: true,
        after: " przed ponowieniem.",
      },
    ]);
    expect(first.matches[0]!.before.length).toBeLessThan(80);
    expect(first.nextPageToken).not.toBe("");
    const page = { ...filter, pageToken: first.nextPageToken };
    const second = await gw.api.searchProjectMessages(page);
    expect(second.matches).toMatchObject([{ threadId, turnId, itemId: "", agent: false, match: "90 sekund" }]);
    expect(second.nextPageToken).toBe("");
    expect(await failure(gw.api.searchProjectMessages({ ...page, query: "90" }))).toContain("page token");
    expect(await failure(gw.api.searchProjectMessages({ ...page, includeArchived: true }))).toContain("page token");
    const other = (await gw.api.createProject({ name: "Elsewhere" })).project!.id;
    expect((await gw.api.searchProjectMessages({ ...filter, projectId: other })).matches).toHaveLength(0);
    const request = create(ui.SearchProjectMessagesRequestSchema, filter);
    expect(
      await failure(
        gw.runtime.runPromise(GatewayStore.use((s) => s.searchProjectMessages(Bun.randomUUIDv7(), request))),
      ),
    ).toContain("Project not found");
    await gw.api.setThreadArchived({ threadId, archived: true });
    expect((await gw.api.searchProjectMessages(page)).matches).toHaveLength(0);
    const archive = { ...filter, includeArchived: true };
    expect((await gw.api.searchProjectMessages(archive)).matches).toMatchObject([{ threadId, archived: true }]);
    await gw.api.deleteThread({ threadId });
    expect((await gw.api.searchProjectMessages(archive)).matches).toHaveLength(0);
  } finally {
    await gw.close();
  }
}, 30_000);

test("forked messages appear once, survive a later source rewind and disappear with the last visible copy", async () => {
  const gw = await startScriptedSqliteTestGateway({
    worker: { hello: { capabilities: ["thread_rewind_v1", "thread_provider_switch_v1"] } },
  });

  try {
    gw.worker.handlers.set("rewindThread", (value, reply) => {
      if (!isMessage(value, RewindThreadSchema)) throw new Error("expected rewind command");
      reply(true, {
        rewind: {
          providerThreadId: value.restoreProviderThreadId || Bun.randomUUIDv7(),
          providerBindingId: value.thread?.providerBindingId ?? "",
        },
      });
    });
    const { projectId, threadId, send, waitFor } = await setup(gw);
    const first = await send("Start");
    await waitFor(first, "completed");
    const turnId = await send("Prefix");
    await waitFor(turnId, "completed");
    const later = await send("Later");
    await waitFor(later, "completed");

    const fork = (
      await gw.api.createThread({
        forkThreadId: threadId,
        forkAtTurnId: turnId,
        provider: Provider.CODEX,
        clientRequestId: "fork",
      })
    ).thread!;

    const ids = async (query: string) =>
      (await gw.api.searchProjectMessages({ projectId, query })).matches.map((m) => m.threadId);

    expect(await ids("Prefix")).toEqual([threadId, threadId]);
    const edit = await gw.api.rewindThread({ threadId, turnId, clientRequestId: "rewind" });
    expect(await ids("Prefix")).toEqual([fork.id, fork.id]);
    expect(await ids("Later")).toEqual([]);
    await gw.api.deleteThread({ threadId: fork.id });
    expect(await ids("Prefix")).toEqual([]);
    await gw.api.restoreThreadRewind({ threadId, rewindId: edit.rewindId });
    expect(await ids("Prefix")).toEqual([threadId, threadId]);
  } finally {
    await gw.close();
  }
}, 30_000);

test("pre-existing imported and moved history pages together without exposing private or superseded content", async () => {
  const gw = await startScriptedSqliteTestGateway();

  try {
    const { projectId, threadId } = await setup(gw);
    const turnId = Bun.randomUUIDv7();
    const hidden = Bun.randomUUIDv7();
    const imported = Bun.randomUUIDv7();

    const snapshot = create(ui.ThreadSnapshotSchema, {
      turns: [
        {
          id: turnId,
          trigger: "user",
          status: "completed",
          messageText: "Plan dostaw",
          inputText: "Private context",
          queuedAt: { seconds: 1700000000n },
        },
        {
          id: hidden,
          trigger: "user",
          status: "completed",
          messageText: "Private revision",
          rewindId: Bun.randomUUIDv7(),
        },
      ],
      items: [
        {
          turnId,
          item: {
            itemId: "old",
            content: { case: "agentMessage", value: { text: "x".repeat(30000) + " Plan jest gotowy." } },
          },
          completedAt: { seconds: 1700000001n },
        },
        {
          turnId: hidden,
          item: { itemId: "old-hidden", content: { case: "agentMessage", value: { text: "Private reply" } } },
        },
        {
          turnId,
          item: { itemId: "old-tool", content: { case: "commandExecution", value: { output: "Private output" } } },
        },
      ],
    });

    await gw.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO computer_moved_threads(thread_id,from_node_id,history,ordinal_turn_id)
        VALUES(${threadId},'previous',${toBinary(ui.ThreadSnapshotSchema, snapshot)},${Bun.randomUUIDv7()})`;
        yield* sql`INSERT INTO turns(id,thread_id,ordinal,trigger,input,first_seq,last_seq,status)
        VALUES(${imported},${threadId},3,'import','{"text":"Plan weekendu"}',5,6,'completed')`;
        yield* sql`INSERT INTO turns(id,thread_id,ordinal,trigger,input,first_seq,last_seq,status,author_user_id)
        VALUES(${Bun.randomUUIDv7()},${threadId},4,'user','{"message":"Hello","text":"Private expansion"}',7,8,'completed',${gw.userId})`;
      }),
    );
    const filter = { projectId, query: "plan", limit: 2 };
    const first = await gw.api.searchProjectMessages(filter);
    expect(first.matches).toMatchObject([
      { turnId: imported, agent: false },
      { turnId, itemId: "old", agent: true },
    ]);
    expect(first.nextPageToken).not.toBe("");
    const second = await gw.api.searchProjectMessages({ ...filter, pageToken: first.nextPageToken });
    expect(second.matches).toMatchObject([{ turnId, agent: false, after: " dostaw" }]);
    expect(second.nextPageToken).toBe("");
    expect((await gw.api.searchProjectMessages({ projectId, query: "Private" })).matches).toHaveLength(0);
  } finally {
    await gw.close();
  }
}, 30_000);
