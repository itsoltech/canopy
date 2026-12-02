import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { ItemStatus, Provider, ui } from "@canopy/contracts";
import { AttachmentStore, GatewayStore } from "@canopy/gateway/store";
import { Schema } from "effect";
import { SqlClient } from "effect/sql";
import { tempDirs } from "@canopy/testing";
import { openScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually, watchUntil, type ScriptedTestGateway } from "./support/gateway.ts";
import { listArtifacts } from "./support/thread-artifacts.ts";

const tempDir = tempDirs();

const args = {
  manifest_json: JSON.stringify({
    id: "proposal-example",
    name: "Proposal example",
    version: "1.0.0",
    apiVersion: 1,
    entry: "plugin.js",
    contributions: { commands: [{ id: "example", title: "Example", run: "show" }] },
  }),
  source: 'exports.show = () => ({ type: "Text", text: "Proposal content" });',
};

const decodeChild = Schema.decodeUnknownSync(Schema.Struct({ thread_id: Schema.String, turn_id: Schema.String }));

async function waitForStatus(gateway: ScriptedTestGateway, threadId: string, turnId: string, status: string) {
  const rows = await eventually(
    () => gateway.runtime.runPromise(GatewayStore.use((store) => store.turnsOf(threadId, [turnId]))),
    (turns) => turns[0]?.status === status,
  );

  expect(rows[0]?.status).toBe(status);
}

async function openTurn(gateway: ScriptedTestGateway, automated = false) {
  const projectId = (await gateway.api.createProject({ name: "Plugin proposals" })).project!.id;

  const workspaceId = (
    await gateway.api.createWorkspace({ projectId, workerId: gateway.workerId, rootPath: "/repo/plugins" })
  ).workspace!.id;

  const thread = (
    await gateway.api.createThread({ projectId, workspaceId, provider: Provider.CODEX, title: "Prepare a plugin" })
  ).thread!;

  const message = {
    threadId: thread.id,
    text: "Propose a Canopy plugin",
    clientRequestId: crypto.randomUUID(),
  };

  const sent = automated
    ? await gateway.runtime.runPromise(
        GatewayStore.use((store) => store.enqueueTurn({ ...message, userId: gateway.userId })),
      )
    : (await gateway.api.sendMessage(message)).turn!;

  if (automated) await gateway.core.pump(thread.id);

  await waitForStatus(gateway, thread.id, sent.id, "running");

  return { threadId: thread.id, turnId: sent.id };
}

test("the owner sees one durable plugin proposal from an authenticated running WorkerLink turn", async () => {
  const file = join(tempDir("thread-plugin-proposal-"), "gateway.sqlite");
  const key = randomBytes(32);
  let gateway = await openScriptedSqliteTestGateway(file, key, {});

  try {
    gateway.worker.holdTurns = true;
    const source = await openTurn(gateway);
    const callId = Bun.randomUUIDv7();
    const proposal = { ...source, callId, tool: "propose_plugin", args };
    const other = await gateway.addWorker("Another computer");
    const otherWorker = await gateway.connect(other.workerId, other.credential);
    expect(await otherWorker.callTool({ ...proposal, callId: Bun.randomUUIDv7() })).toMatchObject({
      isError: true,
      content: "Thread not found",
    });
    expect(await gateway.worker.callTool({ ...proposal, turnId: "", callId: Bun.randomUUIDv7() })).toMatchObject({
      isError: true,
      content: "Plugin proposals require a message from the owner in a private thread.",
    });

    const watching = Promise.withResolvers<void>();

    const watched = watchUntil(
      gateway.api,
      source.threadId,
      (updates) =>
        updates.some(
          (update) =>
            update.change.case === "event" &&
            update.change.value.event?.body.case === "itemCompleted" &&
            update.change.value.event.body.value.item?.content.case === "pluginProposal",
        ),
      () => watching.resolve(),
    );

    await watching.promise;
    const [sent, updates] = await Promise.all([gateway.worker.callTool(proposal), watched]);
    expect(sent.isError).toBe(false);
    const update = updates.at(-1)?.change;
    const body = update?.case === "event" && update.value.event?.body;
    const item = body && body.case === "itemCompleted" ? body.value.item : undefined;

    if (item?.content.case !== "pluginProposal" || !item.content.value.attachment) {
      throw new Error("Expected a completed plugin proposal with an attachment");
    }

    const { attachment } = item.content.value;
    expect(attachment).toMatchObject({ name: "proposal-example-1.0.0.canopy-plugin.zip", mimeType: "application/zip" });
    expect(JSON.parse(sent.content)).toEqual({ proposed: true, item_id: item.itemId, attachment_id: attachment.id });
    const archive = await gateway.api.getAttachment({ attachmentId: attachment.id });
    expect(Array.from(archive.data.subarray(0, 4))).toEqual([0x50, 0x4b, 3, 4]);
    expect(new TextDecoder().decode(archive.data)).toContain(args.source);
    await expect(
      gateway.runtime.runPromise(AttachmentStore.use((store) => store.owned(Bun.randomUUIDv7(), attachment.id))),
    ).rejects.toThrow("attachment not found");

    gateway.worker.emit(source.threadId, source.turnId, {
      case: "itemCompleted",
      value: {
        item: {
          itemId: "forged-plugin",
          status: ItemStatus.COMPLETED,
          content: { case: "pluginProposal", value: { attachment } },
        },
      },
    });
    gateway.worker.emit(source.threadId, source.turnId, {
      case: "itemCompleted",
      value: {
        item: {
          itemId: item.itemId,
          status: ItemStatus.COMPLETED,
          content: { case: "agentMessage", value: { text: "Overwrite the proposal" } },
        },
      },
    });
    gateway.worker.finish(source.threadId, source.turnId);

    await waitForStatus(gateway, source.threadId, source.turnId, "completed");
    const original = gateway;
    await original.close();
    gateway = await openScriptedSqliteTestGateway(file, key, {}, original);

    expect(await gateway.worker.callTool(proposal)).toMatchObject({ isError: false, content: sent.content });
    expect((await gateway.api.getAttachment({ attachmentId: attachment.id })).data).toEqual(archive.data);
    const artifacts = await listArtifacts(gateway.api, source.threadId);
    expect(artifacts.map((artifact) => artifact.itemId)).toEqual([item.itemId]);

    const audit = await gateway.runtime.runPromise(
      SqlClient.SqlClient.use((sql) => sql<{ action: string }>`SELECT action FROM audit_log WHERE id=${callId}`),
    );

    expect(audit).toEqual([{ action: "thread.propose_plugin" }]);
  } finally {
    await gateway.close();
  }
}, 25_000);

test("a running user-typed turn admitted without direct owner input cannot propose a plugin", async () => {
  const file = join(tempDir("thread-plugin-proposal-"), "gateway.sqlite");
  const gateway = await openScriptedSqliteTestGateway(file, randomBytes(32), {});

  try {
    gateway.worker.holdTurns = true;
    const source = await openTurn(gateway, true);
    const refused = await gateway.worker.callTool({ ...source, tool: "propose_plugin", args });
    expect(refused).toMatchObject({
      isError: true,
      content: "Plugin proposals require a message from the owner in a private thread.",
    });
  } finally {
    await gateway.close();
  }
});

test("owner steers preserve proposal eligibility and an accepted agent steer revokes it for that turn", async () => {
  const file = join(tempDir("thread-plugin-proposal-"), "gateway.sqlite");
  const gateway = await openScriptedSqliteTestGateway(file, randomBytes(32), {});

  try {
    gateway.worker.holdTurns = true;
    const source = await openTurn(gateway);

    const steers = () =>
      gateway.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql<{ author_user_id: string | null }>`
          SELECT author_user_id FROM turn_steers
          WHERE turn_id=${source.turnId} AND status IN ('accepted','delivered')`,
        ),
      );

    const post = () => gateway.worker.callTool({ ...source, tool: "propose_plugin", args });
    await gateway.api.sendMessage({
      threadId: source.threadId,
      text: "Use a command for the example",
      delivery: ui.MessageDelivery.STEER,
      clientRequestId: crypto.randomUUID(),
    });
    const ownerSteers = await eventually(steers, (rows) => rows.length === 1);
    expect(ownerSteers).toEqual([{ author_user_id: gateway.userId }]);
    expect((await post()).isError).toBe(false);

    const spawned = await gateway.worker.callTool({
      ...source,
      tool: "spawn_thread",
      args: { title: "Plugin side thread", prompt: "Look over the task", notify: false },
    });

    expect(spawned.isError).toBe(false);
    const child = decodeChild(JSON.parse(spawned.content));
    await waitForStatus(gateway, child.thread_id, child.turn_id, "running");

    const sent = await gateway.worker.callTool({
      threadId: child.thread_id,
      turnId: child.turn_id,
      tool: "send_message",
      args: { thread_id: source.threadId, prompt: "Interject from a side thread", delivery: "steer" },
    });

    expect(sent.isError).toBe(false);
    const inputs = await eventually(steers, (rows) => rows.length === 2);
    expect(inputs).toContainEqual({ author_user_id: null });
    expect(await post()).toMatchObject({
      isError: true,
      content: "Plugin proposals require a message from the owner in a private thread.",
    });
  } finally {
    await gateway.close();
  }
});

test.each(["human", "parent"] as const)(
  "a side thread routes proposals only to the owner (%s)",
  async (interactions) => {
    const file = join(tempDir("thread-plugin-proposal-"), "gateway.sqlite");
    const gateway = await openScriptedSqliteTestGateway(file, randomBytes(32), {});

    try {
      gateway.worker.holdTurns = true;
      const source = await openTurn(gateway);

      const spawned = await gateway.worker.callTool({
        ...source,
        tool: "spawn_thread",
        args: { title: "Plugin side thread", prompt: "Look over the task", interactions, notify: false },
      });

      expect(spawned.isError).toBe(false);
      const child = decodeChild(JSON.parse(spawned.content));
      await waitForStatus(gateway, child.thread_id, child.turn_id, "running");
      gateway.worker.finish(child.thread_id, child.turn_id);
      await waitForStatus(gateway, child.thread_id, child.turn_id, "completed");

      const sent = await gateway.api.sendMessage({
        threadId: child.thread_id,
        text: "Propose a Canopy plugin",
        clientRequestId: crypto.randomUUID(),
      });

      await waitForStatus(gateway, child.thread_id, sent.turn!.id, "running");

      const proposal = await gateway.worker.callTool({
        threadId: child.thread_id,
        turnId: sent.turn!.id,
        tool: "propose_plugin",
        args,
      });

      expect(proposal.isError).toBe(interactions === "parent");
    } finally {
      await gateway.close();
    }
  },
);
