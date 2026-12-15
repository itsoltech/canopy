import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isMessage } from "@bufbuild/protobuf";
import { ExportThreadImageSchema, Provider, type AgentToolCall } from "@canopy/contracts";
import { THREAD_FILE_EXPORT_CAPABILITY, THREAD_IMAGE_REPLIES_CAPABILITY } from "@canopy/domain/release/protocol";
import { tempDir } from "@canopy/testing";
import { ThreadImageExports } from "../../apps/worker/src/images/exports.ts";
import { eventually } from "./support/gateway.ts";
import { startSqliteInstanceFixture } from "./support/instance-fixture.ts";

describe("agent file messages across workers", () => {
  const root = tempDir("canopy-file-sender-");
  const inbox = tempDir("canopy-file-inbox-");
  const exports = new ThreadImageExports();
  let f: Awaited<ReturnType<typeof startSqliteInstanceFixture>>;
  let source: Pick<AgentToolCall, "threadId" | "turnId">;
  const patch = Buffer.from("diff --git a/file b/file\n+" + "zażółć".repeat(36_000));

  beforeAll(async () => {
    f = await startSqliteInstanceFixture({
      gatewayOptions: {
        worker: {
          hello: {
            capabilities: [THREAD_IMAGE_REPLIES_CAPABILITY, THREAD_FILE_EXPORT_CAPABILITY],
            attachmentsRoot: inbox,
          },
        },
      },
    });
    const { gw } = f;
    await f.save(Provider.CODEX, "file-recipient");
    const projectId = (await gw.api.createProject({ name: "Sender" })).project!.id;

    const workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: root })).workspace!
      .id;

    gw.worker.holdTurns = true;
    const threadId = (await gw.api.createThread({ projectId, workspaceId, provider: Provider.CODEX })).thread!.id;
    await eventually(
      () => gw.api.getThread({ threadId }),
      (r) => r.thread?.status === "idle",
    );
    const turn = await f.send(threadId, "Prepare a patch");
    source = { threadId, turnId: turn.id };
    expect(
      (
        await eventually(
          () => gw.api.getThread({ threadId }),
          (r) => r.thread?.status === "running",
        )
      ).thread?.status,
    ).toBe("running");

    const attachments = join(inbox, threadId);
    mkdirSync(attachments);
    writeFileSync(join(root, "changes.patch"), patch);
    writeFileSync(join(root, "data.dat"), Uint8Array.of(0, 255, 0, 1));
    writeFileSync(join(attachments, "private.txt"), "not in workspace");
    exports.assign(threadId, root, attachments);
    gw.worker.handlers.set("exportThreadImage", async (request, reply) => {
      if (!isMessage(request, ExportThreadImageSchema)) return reply(false);

      try {
        reply(true, {
          threadImageExport: await exports.execute(request, {
            cwd: root,
            attachments,
            running: request.threadId === threadId && request.turnId === turn.id,
          }),
        });
      } catch (error) {
        reply(false, { errorMessage: error instanceof Error ? error.message : "Export failed." });
      }
    });
  }, 30_000);

  afterAll(async () => {
    exports.close();
    await f?.close();
  });

  function send(threadId: string, files: string[], delivery: "queue" | "steer", callId = crypto.randomUUID()) {
    return f.gw.worker.callTool({
      ...source,
      tool: "send_message",
      args: { thread_id: threadId, prompt: "Check these files", notify: false, delivery, files },
      callId,
    });
  }

  const received = (id: string) =>
    f.query<{ id: string; name: string; turn_id: string }>(
      "SELECT id,name,turn_id FROM attachments WHERE thread_id=$1 ORDER BY name",
      [id],
    );

  test("a queued batch reaches the other worker once, without embedding file contents in the prompt", async () => {
    const thread = await f.thread(Provider.CODEX);
    const callId = crypto.randomUUID();
    const publish = () => send(thread.id, ["changes.patch", "data.dat"], "queue", callId);
    const reply = await publish();
    expect(reply.isError, reply.content).toBe(false);
    expect(JSON.parse(reply.content)).toMatchObject({ attachment_count: 2 });
    expect((await publish()).content).toBe(reply.content);
    const files = await received(thread.id);
    expect(files.map((file) => file.name)).toEqual(["changes.patch", "data.dat"]);
    expect((await f.finished(thread.id, files[0]!.turn_id)).status).toBe("completed");

    const text = f
      .inputs()
      .flatMap((r) => r.parts.map((p) => p.text))
      .join("\n");

    expect(text).toContain("The agent attached 2 files");
    expect(text).toContain("Check these files");
    expect(text).not.toContain("diff --git");

    for (const file of files) {
      const path = join(f.host.attachmentsRoot, thread.id, file.id, file.name);
      expect(text).toContain(path);
      expect(readFileSync(path)).toEqual(readFileSync(join(root, file.name)));
    }
  }, 25_000);

  async function setLimits(maxFileBytes: number, maxMessageBytes: number, maxFiles: number) {
    const { api } = f.gw;
    const { user } = await api.getSettings({});
    await api.updateUserSettings({
      expectedVersion: user!.version,
      attachmentLimits: { maxFileBytes: BigInt(maxFileBytes), maxMessageBytes: BigInt(maxMessageBytes), maxFiles },
    });
  }

  test("owner limits allow a 40 MiB file and eleven files over 50 MiB in one message", async () => {
    const thread = await f.thread(Provider.CODEX);
    const mib = 1024 ** 2;
    const names = ["large.dat", "smaller.dat", ...Array.from({ length: 9 }, (_, i) => `part-${i}.txt`)];
    writeFileSync(join(root, names[0]!), Buffer.alloc(40 * mib, 42));
    writeFileSync(join(root, names[1]!), Buffer.alloc(10 * mib, 23));

    for (const name of names.slice(2)) writeFileSync(join(root, name), "x");

    await setLimits(40 * mib, 50 * mib + 9, 11);

    try {
      const reply = await send(thread.id, names, "queue");
      expect(reply.isError, reply.content).toBe(false);
      expect(JSON.parse(reply.content)).toMatchObject({ attachment_count: 11 });
      const files = await received(thread.id);
      expect(files.map((file) => file.name)).toEqual(names.toSorted());
      expect((await f.finished(thread.id, files[0]!.turn_id)).status).toBe("completed");

      for (const file of files) {
        const path = join(f.host.attachmentsRoot, thread.id, file.id, file.name);
        expect(readFileSync(path).equals(readFileSync(join(root, file.name)))).toBe(true);
      }
    } finally {
      await setLimits(40 * mib, 100 * mib, 10);
    }
  }, 45_000);

  test("a running sender respects updated owner limits and rejects the whole batch", async () => {
    const thread = await f.thread(Provider.CODEX);
    writeFileSync(join(root, "one.txt"), "x");
    writeFileSync(join(root, "two.txt"), "xy");
    writeFileSync(join(root, "extra.txt"), "xyz");
    writeFileSync(join(root, "five.txt"), "abcde");
    await setLimits(4, 6, 2);

    try {
      const rejected = async (names: string[], reason: string) => {
        const reply = await send(thread.id, names, "queue");
        expect(reply.isError).toBe(true);
        expect(reply.content).toContain(reason);
      };

      await rejected(["one.txt", "two.txt", "extra.txt"], "up to 2 attachments");
      await rejected(["five.txt"], "remaining attachment limit");
      await rejected(["data.dat", "extra.txt"], "message size limit");
      expect(await received(thread.id)).toEqual([]);
      expect(await f.query("SELECT id FROM turns WHERE thread_id=$1", [thread.id])).toEqual([]);
      expect(await f.query("SELECT call_id FROM thread_image_publications WHERE turn_id=$1", [source.turnId])).toEqual(
        [],
      );

      await setLimits(4, 7, 2);
      const accepted = await send(thread.id, ["data.dat", "extra.txt"], "queue");
      expect(accepted.isError, accepted.content).toBe(false);
      expect((await f.finished(thread.id, JSON.parse(accepted.content).turn_id)).status).toBe("completed");
    } finally {
      await setLimits(40 * 1024 ** 2, 100 * 1024 ** 2, 10);
    }
  }, 25_000);

  test("a workspace violation rejects the whole message before a steer or attachment reaches the recipient", async () => {
    const thread = await f.thread(Provider.CODEX);
    const reply = await send(thread.id, ["changes.patch", join(inbox, source.threadId, "private.txt")], "steer");
    expect(reply.isError).toBe(true);
    expect(reply.content).toContain("outside");
    expect(await received(thread.id)).toEqual([]);
    expect(await f.query("SELECT id FROM turns WHERE thread_id=$1", [thread.id])).toEqual([]);
  });

  test("an unsupported file steer stays queued across a recipient read and moves its binding to the next turn", async () => {
    const { worker } = f.gw;

    const spawn = await worker.callTool({
      ...source,
      tool: "spawn_thread",
      args: { title: "Consumer", prompt: "Review", notify: false },
    });

    expect(spawn.isError, spawn.content).toBe(false);
    const { thread_id: threadId, turn_id: turnId } = JSON.parse(spawn.content);
    expect(await eventually(async () => worker.started.has(turnId), Boolean)).toBe(true);
    const reply = await send(threadId, ["changes.patch"], "steer");
    expect(reply.isError, reply.content).toBe(false);
    expect(JSON.parse(reply.content)).toMatchObject({ delivery: "steer", turn_id: turnId });

    const [file] = await eventually(
      () => received(threadId),
      (rows) => !!rows[0] && rows[0].turn_id !== turnId,
    );

    expect(file?.turn_id).not.toBe(turnId);
    const read = await worker.callTool({ threadId, turnId, tool: "get_thread", args: { thread_id: source.threadId } });
    expect(read.isError, read.content).toBe(false);
    expect(JSON.parse(read.content).messages).toEqual([]);
    const answer = "Review ".repeat(1100);
    worker.finish(threadId, turnId, answer);
    const input = await eventually(async () => worker.started.get(file!.turn_id), Boolean);
    expect(input?.attachments.map((a) => a.attachmentId)).toEqual([file!.id]);
    expect(input?.text).toContain(input!.attachments[0]!.path);
    const status = await worker.callTool({ ...source, tool: "get_thread", args: { thread_id: threadId } });
    const cursor = JSON.parse(status.content).last_message_cursor;
    expect(cursor).toBeString();

    const page = await worker.callTool({
      ...source,
      tool: "read_thread",
      args: { thread_id: threadId, message_cursor: cursor },
    });

    expect(JSON.parse(page.content)).toEqual({ text: answer, next_cursor: null });
    worker.finish(threadId, file!.turn_id);
  });

  test("a file steer reaches the active turn on the other worker", async () => {
    const thread = await f.thread(Provider.CODEX);
    const turn = await f.send(thread.id, "HOLD:agent-files");

    try {
      expect(await eventually(async () => f.host.runningTurns().some((t) => t.turnId === turn.id), Boolean)).toBe(true);
      const reply = await send(thread.id, ["changes.patch"], "steer");
      expect(reply.isError, reply.content).toBe(false);
      expect(JSON.parse(reply.content)).toMatchObject({ delivery: "steer", turn_id: turn.id });
      const [file] = await received(thread.id);
      expect(file?.turn_id).toBe(turn.id);
      const path = join(f.host.attachmentsRoot, thread.id, file!.id, "changes.patch");
      expect(
        await eventually(async () => f.inputs().some((r) => r.parts.some((p) => p.text?.includes(path))), Boolean),
      ).toBe(true);
      expect(readFileSync(path)).toEqual(patch);
    } finally {
      await f.release("agent-files");
      await f.finished(thread.id, turn.id);
    }
  }, 25_000);
});
