import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { JsonObject } from "@canopy/domain";
import { randomBytes } from "node:crypto";
import { createServer, type AddressInfo } from "node:net";
import { create, toJson } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { InteractionKind, MentionKind, PermissionMode, Provider, ui, computerLink as link } from "@canopy/contracts";
import { INLINE_ATTACHMENTS, nodeRef, REMOTE_THREADS, STEER_ATTACHMENTS } from "@canopy/domain/computers";
import { STEER_ATTACHMENTS_CAPABILITY } from "@canopy/domain/release/protocol";
import { dockerAvailable } from "@canopy/db/testing";
import { AsyncChannel } from "@canopy/transport";
import { remoteServe, uiHandlers } from "@canopy/gateway/api";
import { QUEUED_PROMPT_EDIT } from "../../apps/gateway/src/computers/capabilities.ts";
import { LinkedComputers } from "../../apps/gateway/src/computers/runtime.ts";
import { linkedComputers } from "./support/computers.ts";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { methodNamed } from "../../apps/gateway/src/computers/remote.ts";
import { linkClient } from "../../apps/gateway/src/computers/transport.ts";
import { gatewayFailure } from "../../apps/web/src/lib/server/gateway-errors.ts";
import { sseResponse } from "../../apps/web/src/lib/server/sse.ts";
import { awayLabel } from "@canopy/domain/computer-presence";
import { resolvePendingSend } from "@canopy/client-state/pending-send";
import { setTimeout as delay } from "node:timers/promises";
import {
  answers,
  eventually as poll,
  failure,
  startTestGateway,
  watchUntil,
  type TestGateway,
} from "./support/gateway.ts";

async function eventually(predicate: () => Promise<boolean>, timeoutMs = 5000) {
  expect(await poll(predicate, Boolean, timeoutMs)).toBe(true);
}

const id = () => crypto.randomUUID();

/** Listeners keep their port across the listener toggle, as configured computers do. */
const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });

/** Stage 2 of docs/linked-computers.md: computer A shows and drives threads whose home is computer B. */
describe.skipIf(!dockerAvailable)("remote threads across two linked gateways", () => {
  let a: TestGateway;
  let b: TestGateway;
  let sa: ComputerStore;
  let sb: ComputerStore;
  let la: LinkedComputers;
  let lb: LinkedComputers;
  let project = "";
  let workspace = "";
  let bNode = "";
  const q = (value: string) => `${value}~${nodeRef(bNode)}`;

  const linkedB = (extra: Partial<ConstructorParameters<typeof LinkedComputers>[0]> = {}, port = 0) =>
    linkedComputers({
      store: sb,
      host: "127.0.0.1",
      port,
      heartbeatMs: 100,
      serve: remoteServe(uiHandlers(b.core)),
      capabilities: ["presence", "unlink", REMOTE_THREADS, INLINE_ATTACHMENTS, STEER_ATTACHMENTS, QUEUED_PROMPT_EDIT],
      ...extra,
    });

  async function restartB(extra: Partial<ConstructorParameters<typeof LinkedComputers>[0]> = {}) {
    const port = lb.options.network.status().port;
    await lb.close();
    lb = linkedB(extra, port);
    b.core.computers = lb;
    b.core.network = lb.options.network;
    await lb.start();
  }

  const reachable = () =>
    eventually(async () => la.reachable().includes(bNode) && lb.reachable().includes(la.hello().nodeId), 15_000);

  beforeAll(async () => {
    a = await startTestGateway({ role: "desktop" });
    b = await startTestGateway({
      role: "desktop",
      worker: { hello: { capabilities: [STEER_ATTACHMENTS_CAPABILITY] } },
    });
    sa = new ComputerStore(a.runtime, a.userId, randomBytes(32));
    sb = new ComputerStore(b.runtime, b.userId, randomBytes(32));
    la = linkedComputers({
      store: sa,
      host: "127.0.0.1",
      port: await freePort(),
      heartbeatMs: 100,
      serve: remoteServe(uiHandlers(a.core)),
      capabilities: ["presence", "unlink", REMOTE_THREADS],
    });
    lb = linkedB({}, await freePort());
    a.core.computers = la;
    a.core.network = la.options.network;
    b.core.computers = lb;
    b.core.network = lb.options.network;
    await la.start();
    await lb.start();
    bNode = lb.hello().nodeId;
    const invitation = await a.api.createComputerPairing({});
    await b.api.linkComputer({ address: la.addresses[0]!, code: invitation.code });
    await reachable();
    project = (await b.api.createProject({ name: "Laptop project" })).project!.id;
    workspace = (
      await b.api.createWorkspace({
        projectId: project,
        workerId: b.workerId,
        rootPath: "/repo/repo-a",
        label: "laptop",
      })
    ).workspace!.id;
  }, 90_000);
  afterAll(async () => {
    await Promise.allSettled([la?.close(), lb?.close()]);
    await a?.close();
    await b?.close();
  }, 20_000);

  test("A's overview lists B's workers and projects next to its own, qualified and marked with B's machine", async () => {
    await eventually(async () => (await a.api.getOverview({})).workers.some((w) => w.id === q(b.workerId)));
    const overview = await a.api.getOverview({});
    const worker = overview.workers.find((w) => w.id === q(b.workerId));
    expect(worker?.nodeId).toBe(bNode);
    expect(overview.workers.find((w) => w.id === a.workerId)?.nodeId).toBe("");
    expect(overview.projects.find((p) => p.id === q(project))?.workspaces.map((w) => [w.id, w.workerId])).toEqual([
      [q(workspace), q(b.workerId)],
    ]);
    expect(overview.computers.map((c) => [c.nodeId, c.status, c.capabilities.includes(REMOTE_THREADS)])).toEqual([
      [bNode, "connected", true],
    ]);
    // B serves only its own: A's worker does not come back to A through B.
    expect(overview.workers.filter((w) => w.id.includes("~")).every((w) => w.id.endsWith(`~${nodeRef(bNode)}`))).toBe(
      true,
    );
    expect(overview.workers.filter((w) => w.id.startsWith(a.workerId))).toHaveLength(1);
    await eventually(async () => (await a.api.listModels({})).workers.some((w) => w.workerId === q(b.workerId)));
  }, 20_000);

  let thread = "";
  test("a thread created from A on B's worker lives on B and streams back live", async () => {
    const created = (
      await a.api.createThread({
        projectId: q(project),
        workspaceId: q(workspace),
        title: "From A",
        provider: Provider.CODEX,
        permissionMode: PermissionMode.ASK,
        initialMessage: "hello from A",
        clientRequestId: id(),
      })
    ).thread!;

    thread = created.id;
    expect(thread.endsWith(`~${nodeRef(bNode)}`)).toBe(true);
    expect(created.nodeId).toBe(bNode);
    const plain = thread.split("~")[0]!;
    expect((await b.api.getThread({ threadId: plain })).thread?.title).toBe("From A");
    await eventually(async () => b.worker.created.some((c) => c.threadId === plain));
    // A's own database holds no copy.
    expect(await failure(a.core.getThread(plain))).toBeTruthy();
    const updates = await watchUntil(a.api, thread, (u) => answers(u).includes("Echo: hello from A"));
    expect(answers(updates)).toContain("Echo: hello from A");
    const snapshot = updates[0]?.change.case === "snapshot" ? updates[0].change.value : undefined;
    expect(snapshot?.thread?.id).toBe(thread);
    await eventually(async () =>
      (await a.api.listThreads({ sidebarOnly: true })).threads.some((t) => t.id === thread && t.nodeId === bNode),
    );
    await eventually(async () =>
      (await a.api.listThreads({ projectId: q(project) })).threads.some((t) => t.id === thread),
    );
    // The echo precedes turnFinished; settle it before the next test holds new turns.
    await eventually(async () => (await b.api.getThread({ threadId: plain })).thread?.status === "idle");
  }, 25_000);

  test("send, steer, queue and interrupt from A are applied on B; effects come back through the stream", async () => {
    const plain = thread.split("~")[0]!;
    b.worker.holdTurns = true;

    try {
      const sent = await a.api.sendMessage({ threadId: thread, text: "long task", clientRequestId: id() });
      const running = sent.turn!.id;
      expect(running.endsWith(`~${nodeRef(bNode)}`)).toBe(true);
      await eventually(async () => (await b.api.getThread({ threadId: plain })).thread?.status === "running");

      const steer = await a.api.sendMessage({
        threadId: thread,
        text: "also this, swarm it",
        playfulMode: true,
        clientRequestId: id(),
        delivery: ui.MessageDelivery.STEER,
      });

      expect(steer.steer?.text).toBe("also this, swarm it");
      await eventually(async () =>
        [...b.worker.steered.values()].includes(
          "also this, swarm it\n\n[canopy] When it makes sense, split independent parts of this task among subagents or workers and run them in parallel.",
        ),
      );
      const queued = (await a.api.sendMessage({ threadId: thread, text: "later", clientRequestId: id() })).turn!;
      expect(queued.status).toBe("queued");

      const file = (await a.api.uploadAttachment({ name: "notes.txt", data: new TextEncoder().encode("queued notes") }))
        .attachment!;

      const edited = (
        await a.api.editQueuedTurn({
          turnId: queued.id,
          expectedRevision: queued.revision,
          text: "read [notes.txt]",
          attachmentIds: [file.id],
          attachmentsComplete: true,
          mentionsComplete: true,
          mentions: [{ kind: MentionKind.ATTACHMENT, name: file.id, label: "notes.txt", start: 5, end: 16 }],
        })
      ).turn!;

      const homeFile = edited.attachments[0]!;
      expect(homeFile.id).toEndWith(`~${nodeRef(bNode)}`);
      expect(edited.mentions.map((m) => m.name)).toEqual([homeFile.id]);
      expect(
        new TextDecoder().decode((await b.api.getAttachment({ attachmentId: homeFile.id.split("~")[0]! })).data),
      ).toBe("queued notes");
      await a.api.deleteQueuedTurn({ turnId: queued.id });
      const watched = await watchUntil(a.api, thread, (u) => u.some((x) => x.change.case === "snapshot"));
      const turns = watched[0]?.change.case === "snapshot" ? watched[0].change.value.turns : [];
      expect(turns.find((t) => t.id === queued.id)?.withdrawn).toBe("deleted");
      await a.api.interruptThread({ threadId: thread });
      await eventually(async () =>
        b.worker.commands.some((c) => c.case === "interruptTurn" && c.value.threadId === plain),
      );
      b.worker.finish(plain, running.split("~")[0]!);
      await eventually(async () => (await b.api.getThread({ threadId: plain })).thread?.status === "idle");
    } finally {
      b.worker.holdTurns = false;
    }
  }, 25_000);

  test("a timed-out steer resolves by the same request id without another delivery", async () => {
    const plain = thread.split("~")[0]!;
    b.worker.holdTurns = true;
    const send = b.core.sendMessage.bind(b.core);
    const clientRequestId = id();
    let first = true;
    let pending = false;
    let attempts = 0;
    let running = "";

    b.core.sendMessage = async (request, linked) => {
      if (request.clientRequestId === clientRequestId && first) {
        first = false;
        await delay(200);
      }

      return send(request, linked);
    };

    try {
      running = (await a.api.sendMessage({ threadId: thread, text: "Running task", clientRequestId: id() })).turn!.id;
      await eventually(async () => (await b.api.getThread({ threadId: plain })).thread?.status === "running");

      const request = {
        threadId: thread,
        text: "Additional instruction",
        clientRequestId,
        delivery: ui.MessageDelivery.STEER,
      };

      const result = await resolvePendingSend(() => a.api.sendMessage(request, { timeoutMs: attempts++ ? 3000 : 50 }), {
        uncertain: (error) => ConnectError.from(error).code === Code.DeadlineExceeded,
        onWaiting: () => {
          pending = true;
        },
        retryMs: 300,
      });

      expect(pending).toBe(true);
      expect(result.steer).toBeDefined();
      const again = await a.api.sendMessage(request);
      expect(again.steer?.id).toBe(result.steer!.id);
      await eventually(async () => b.worker.steered.has(result.steer!.id.split("~")[0]!));
      expect(
        b.worker.commands.filter((c) => c.case === "steerTurn" && c.value.inputId === result.steer!.id.split("~")[0]),
      ).toHaveLength(1);
      expect(
        (
          await sb.query<{ count: string }>(
            "SELECT count(*)::text AS count FROM turn_steers WHERE thread_id=$1::uuid AND client_request_id=$2",
            [plain, clientRequestId],
          )
        )[0]?.count,
      ).toBe("1");
    } finally {
      b.core.sendMessage = send;

      if (running) b.worker.finish(plain, running.split("~")[0]!);
      b.worker.holdTurns = false;
      await eventually(async () => (await b.api.getThread({ threadId: plain })).thread?.status === "idle");
    }
  }, 10_000);

  test("announced update closes BFF streams quietly, keeps A live, and reconnects automatically", async () => {
    const abort = new AbortController();
    const states: string[] = [];
    let overviewError: unknown;

    const overview = (async () => {
      try {
        for await (const update of a.api.watchOverview({}, { signal: abort.signal, timeoutMs: 0 }))
          if (update.change.case === "computer" && update.change.value.nodeId === bNode)
            states.push(update.change.value.status);
      } catch (cause) {
        if (!abort.signal.aborted) overviewError = cause;
      }
    })();

    const response = sseResponse(
      new Request("http://localhost/events", { signal: abort.signal }),
      (signal) => a.api.watchThread({ threadId: thread }, { signal, timeoutMs: 0 }),
      (value) => toJson(ui.ThreadUpdateSchema, value),
    );

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();

    try {
      expect(decoder.decode((await reader.read()).value)).toContain("event: ready");
      expect(decoder.decode((await reader.read()).value)).toContain("data:");

      const remaining = (async () => {
        let text = "";

        for (;;) {
          const value = await reader.read();

          if (value.done) return text;
          text += decoder.decode(value.value);
        }
      })();

      await lb.announce("updating");
      await eventually(async () => states.includes("updating"));
      await lb.close();
      await eventually(async () => !la.reachable().includes(bNode));
      const computer = (await a.api.getComputers({})).peers.find((peer) => peer.nodeId === bNode)!;
      expect(computer.status).toBe("updating");
      expect(awayLabel(computer)).toBe("Updating…");
      expect(await remaining).not.toContain("event: failure");
      expect(overviewError).toBeUndefined();
      expect((await a.api.getOverview({})).workers.some((worker) => worker.id === a.workerId)).toBe(true);

      try {
        await a.api.sendMessage({ threadId: thread, text: "do not queue", clientRequestId: id() });
        throw new Error("Expected an away refusal");
      } catch (cause) {
        expect(cause).toBeInstanceOf(ConnectError);
        expect(ConnectError.from(cause).code).toBe(Code.FailedPrecondition);
        expect(gatewayFailure(cause)).toMatchObject({ status: 409, scope: "computer" });
      }

      const away = sseResponse(
        new Request("http://localhost/events"),
        (signal) => a.api.watchThread({ threadId: thread }, { signal, timeoutMs: 0 }),
        (value) => toJson(ui.ThreadUpdateSchema, value),
      );

      const awayFrames = await away.text();
      expect(awayFrames).toContain("event: away");
      expect(awayFrames).not.toContain("event: failure");

      await restartB();
      await reachable();
      await eventually(async () => states.at(-1) === "connected");
      expect(overviewError).toBeUndefined();
      expect((await a.api.getThread({ threadId: thread })).thread?.id).toBe(thread);
    } finally {
      abort.abort();
      await reader.cancel();
      await overview;
    }
  }, 35_000);

  test("approvals asked on B are answered from A and reach B's worker", async () => {
    const plain = thread.split("~")[0]!;
    const requestId = id();

    const updates = await watchUntil(
      a.api,
      thread,
      (u) => u.some((x) => x.change.case === "interaction" && x.change.value.status === "allowed"),
      (update) => {
        if (update.change.case === "snapshot")
          b.worker.ask({
            requestId,
            threadId: plain,
            kind: InteractionKind.PERMISSION,
            toolName: "shell",
            requestJson: "{}",
          });

        if (update.change.case === "interaction" && update.change.value.status === "pending") {
          expect(update.change.value.requestId).toBe(q(requestId));
          void a.api.answerInteraction({ requestId: update.change.value.requestId, allow: true });
        }
      },
    );

    expect(updates.some((u) => u.change.case === "interaction")).toBe(true);
    await eventually(async () => b.worker.interactionAnswers.some((x) => x.requestId === requestId && x.allow));
  }, 20_000);

  test("a file attached on A travels with the message to B", async () => {
    const file = (await a.api.uploadAttachment({ name: "notes.txt", data: new TextEncoder().encode("remote notes") }))
      .attachment!;

    const turn = (
      await a.api.sendMessage({ threadId: thread, text: "see file", clientRequestId: id(), attachmentIds: [file.id] })
    ).turn!;

    expect(turn.attachments.map((x) => [x.name, x.id.endsWith(`~${nodeRef(bNode)}`)])).toEqual([["notes.txt", true]]);
    await eventually(async () => (b.worker.attachments.get(turn.id.split("~")[0]!) ?? []).length === 1);
  }, 20_000);

  test("attachment steers reach the thread's home; an older home queues them with an accurate note", async () => {
    const plain = thread.split("~")[0]!;
    await eventually(async () => (await b.api.getThread({ threadId: plain })).thread?.status === "idle");
    b.worker.holdTurns = true;

    const running = (await a.api.sendMessage({ threadId: thread, text: "hold for files", clientRequestId: id() }))
      .turn!;

    try {
      await eventually(async () => b.worker.started.has(running.id.split("~")[0]!));

      const send = async () => {
        const file = (await a.api.uploadAttachment({ name: "steer.txt", data: new TextEncoder().encode("home bytes") }))
          .attachment!;

        return a.api.sendMessage({
          threadId: thread,
          text: "read the file",
          clientRequestId: id(),
          attachmentIds: [file.id],
          delivery: ui.MessageDelivery.STEER,
        });
      };

      const sent = await send();
      expect(sent.steer?.attachments.map((f) => f.name)).toEqual(["steer.txt"]);
      const steerId = sent.steer!.id.split("~")[0]!;
      await eventually(async () => b.worker.started.has(steerId));
      const input = b.worker.started.get(steerId)!;
      expect(input.attachments[0]!.path).toContain(plain);
      expect(input.text).toContain(input.attachments[0]!.path);
      const stored = await b.api.getAttachment({ attachmentId: input.attachments[0]!.attachmentId });
      expect(new TextDecoder().decode(stored.data)).toBe("home bytes");

      // Emulate the previous home's SendMessage, which always queued files.
      const handlers = uiHandlers(b.core);
      await restartB({
        capabilities: ["presence", "unlink", REMOTE_THREADS, INLINE_ATTACHMENTS],
        serve: remoteServe({
          ...handlers,
          sendMessage: (request, context) =>
            handlers.sendMessage(
              create(ui.SendMessageRequestSchema, { ...request, delivery: ui.MessageDelivery.QUEUE }),
              context,
            ),
        }),
      });
      await reachable();
      const fallback = await send();
      expect(fallback.steer).toBeUndefined();
      expect(fallback.turn?.attachments.map((f) => f.name)).toEqual(["steer.txt"]);
      expect(fallback.deliveryNote).toBe(
        "This computer cannot steer messages with files yet. Your message runs as the next turn.",
      );

      const incompatibleEdit = await failure(
        a.api.editQueuedTurn({
          turnId: fallback.turn!.id,
          text: "change model",
          model: "another-model",
          expectedRevision: fallback.turn!.revision,
        }),
      );

      expect(incompatibleEdit).toContain("Update Canopy on the linked computer");
      await a.api.deleteQueuedTurn({ turnId: fallback.turn!.id });
    } finally {
      await restartB();
      await reachable();
      b.worker.holdTurns = false;
      b.worker.finish(plain, running.id.split("~")[0]!);
      await eventually(async () => (await b.api.getThread({ threadId: plain })).thread?.status === "idle");
    }
  }, 30_000);

  test("a file placed in the text on A keeps its place on B; an older B gets the text without the badge", async () => {
    const text = "read [placed.txt] first";

    const send = async () => {
      const file = (await a.api.uploadAttachment({ name: "placed.txt", data: new TextEncoder().encode("placed") }))
        .attachment!;

      const turn = (
        await a.api.sendMessage({
          threadId: thread,
          text,
          clientRequestId: id(),
          attachmentIds: [file.id],
          mentions: [{ kind: MentionKind.ATTACHMENT, name: file.id, label: "placed.txt", start: 5, end: 17 }],
        })
      ).turn!;

      const started = await poll(
        async () => b.worker.started.get(turn.id.split("~")[0]!),
        (input) => input !== undefined,
      );

      expect(started).toBeDefined();

      return { turn, started: started! };
    };

    // The badge follows the file to B (its id there, qualified like the file's).
    const placed = await send();
    expect(placed.turn.attachments[0]!.id).toEndWith(`~${nodeRef(bNode)}`);
    expect(placed.turn.mentions.map((m) => [m.name, text.slice(m.start, m.end)])).toEqual([
      [placed.turn.attachments[0]!.id, "[placed.txt]"],
    ]);
    expect(placed.started.text).toEndWith("\n\nread [Attachment 1: placed.txt] first");

    // A home without INLINE_ATTACHMENTS: the same message, the placeholder as plain text, the file as always.
    await restartB({ capabilities: ["presence", "unlink", REMOTE_THREADS] });
    await reachable();
    const plain = await send();
    expect(plain.turn.mentions).toEqual([]);
    expect(plain.turn.attachments.map((x) => x.name)).toEqual(["placed.txt"]);
    expect(plain.started.text).toEndWith("\n\nread [placed.txt] first");
    expect(plain.started.text).not.toContain("Attachment 1");
    await restartB();
    await reachable();
  }, 30_000);

  test("A's live overview follows B's threads and B's presence", async () => {
    const controller = new AbortController();
    const seen: ui.OverviewUpdate[] = [];

    const reading = (async () => {
      try {
        for await (const u of a.api.watchOverview({}, { signal: controller.signal })) seen.push(u);
      } catch {
        /* aborted */
      }
    })();

    try {
      await eventually(async () => seen.some((u) => u.change.case === "thread" && u.change.value.id === thread));

      const direct = (
        await b.api.createThread({
          projectId: project,
          workspaceId: workspace,
          title: "On B",
          provider: Provider.CODEX,
          clientRequestId: id(),
        })
      ).thread!;

      await eventually(async () =>
        seen.some(
          (u) => u.change.case === "thread" && u.change.value.id === q(direct.id) && u.change.value.nodeId === bNode,
        ),
      );
      await lb.announce("updating");
      await eventually(async () =>
        seen.some((u) => u.change.case === "computer" && u.change.value.status === "updating"),
      );
      await lb.announce("connected");
      await reachable();
    } finally {
      controller.abort();
      await reading;
    }
  }, 25_000);

  test("an unreachable partner fails fast with a clear reason and no work waits for it", async () => {
    const plain = thread.split("~")[0]!;
    const before = (b.worker.inputs.get(plain) ?? []).length;
    // This legacy peer has no durable mirror; preserve the last-known response for this query.
    await eventually(async () => (await a.api.listThreads({})).threads.some((t) => t.nodeId === bNode));
    await b.api.updateNetworkAccess({ action: "set_enabled", enabled: false });
    await a.api.updateNetworkAccess({ action: "set_enabled", enabled: false });
    await eventually(async () => (await a.api.getComputers({})).peers[0]?.status === "unreachable", 10_000);
    const started = Date.now();
    expect(await failure(a.api.sendMessage({ threadId: thread, text: "while away", clientRequestId: id() }))).toMatch(
      /is unreachable since \d{1,2}:\d\d/,
    );
    expect(await failure(a.api.answerInteraction({ requestId: q(id()), allow: true }))).toContain("unreachable");
    expect(Date.now() - started).toBeLessThan(1500);
    expect((await a.api.getOverview({})).workers.some((w) => w.nodeId === bNode)).toBe(true);
    expect((await a.api.listThreads({})).threads.some((t) => t.nodeId === bNode)).toBe(true);
    await a.api.updateNetworkAccess({ action: "set_enabled", enabled: true });
    await b.api.updateNetworkAccess({ action: "set_enabled", enabled: true });
    await reachable();
    await Bun.sleep(300);
    expect((b.worker.inputs.get(plain) ?? []).length).toBe(before);
    const snapshot = await watchUntil(b.api, plain, (u) => u.length > 0);
    const turns = snapshot[0]?.change.case === "snapshot" ? snapshot[0].change.value.turns : [];
    expect(turns.some((t) => t.inputText.includes("while away"))).toBe(false);
  }, 40_000);

  test("a partner without remote threads shows that it needs an update", async () => {
    await restartB({ capabilities: ["presence", "unlink"] });
    await eventually(async () => (await a.api.getComputers({})).peers[0]?.status === "connected", 15_000);
    expect((await a.api.getComputers({})).peers[0]!.capabilities).toEqual(["presence", "unlink"]);
    expect(await failure(a.api.getThread({ threadId: thread }))).toContain("needs an update to share its threads");
    expect((await a.api.getOverview({})).workers.some((w) => w.nodeId === bNode)).toBe(true);
    await restartB();
    await reachable();
  }, 40_000);

  test("only thread actions cross the link; requests that point elsewhere are refused", async () => {
    const aNode = la.hello().nodeId;

    const call = async (name: string, request: JsonObject) => {
      const method = methodNamed(name)!;

      for await (const m of lb.remote(aNode, method, create(method.input, request), AbortSignal.timeout(5000)))
        return m;

      return undefined;
    };

    expect(await failure(call("GetSettings", {}))).toContain("does not share");
    expect(await failure(call("ListProviderInstances", {}))).toContain("does not share");
    expect(await failure(call("GetThread", { threadId: `${id()}~${nodeRef(bNode)}` }))).toContain("another computer");
    expect(await failure(a.api.answerThreadSecret({ requestId: q(id()), value: "secret" }))).toBeTruthy();
    // Schedules of a thread are listed at its home.
    expect((await a.api.listSchedules({ threadId: thread })).schedules).toEqual([]);
  }, 20_000);

  test("secret decisions reach only their home and keep the value out of responses and the forwarding database", async () => {
    b.worker.holdTurns = true;

    const created = (
      await b.api.createThread({
        projectId: project,
        workspaceId: workspace,
        provider: Provider.CODEX,
        initialMessage: "Work",
      })
    ).thread!;

    const updates = await watchUntil(
      b.api,
      created.id,
      (u) =>
        u.some((v) => v.change.case === "turn" && v.change.value.status === "running") ||
        u.some((v) => v.change.case === "snapshot" && v.change.value.turns.some((t) => t.status === "running")),
    );

    const turns = updates.flatMap((u) => {
      if (u.change.case === "turn") return [u.change.value];

      if (u.change.case === "snapshot") return u.change.value.turns;

      return [];
    });

    const turnId = turns.find((t) => t.status === "running")!.id;
    const requestId = id();

    const waiting = b.worker.callTool({
      threadId: created.id,
      turnId,
      callId: requestId,
      tool: "request_secret",
      args: { label: "Linked token", description: "Access the development account." },
    });

    await eventually(
      async () => (await sb.query("SELECT id FROM thread_secrets WHERE id=$1::uuid", [requestId])).length === 1,
    );
    const secretSnapshot = await watchUntil(a.api, q(created.id), (u) => u.some((v) => v.change.case === "snapshot"));
    const snapshot = secretSnapshot.find((u) => u.change.case === "snapshot");
    expect(
      snapshot?.change.case === "snapshot" && snapshot.change.value.secrets.some((s) => s.requestId === q(requestId)),
    ).toBe(true);
    const value = crypto.randomUUID();
    const saved = await a.api.answerThreadSecret({ requestId: q(requestId), value });
    expect(saved.secret?.status).toBe("saved");
    expect(saved.secret?.requestId).toBe(q(requestId));
    expect(JSON.stringify(toJson(ui.ThreadSecretResponseSchema, saved)).includes(value)).toBe(false);
    expect(await sa.query("SELECT id FROM thread_secrets WHERE id=$1::uuid", [requestId])).toEqual([]);
    expect((await a.api.revokeThreadSecret({ requestId: q(requestId) })).secret?.status).toBe("revoked");
    await waiting;
    expect(await sb.query("SELECT status,ciphertext FROM thread_secrets WHERE id=$1::uuid", [requestId])).toEqual([
      { status: "revoked", ciphertext: null },
    ]);
    b.worker.finish(created.id, turnId);
    b.worker.holdTurns = false;
  }, 20_000);

  test("after unlink neither side can reach the other's threads, including over a raw pinned stream", async () => {
    const aNode = la.hello().nodeId;
    await a.api.manageComputer({ action: "unlink", nodeId: bNode });
    await eventually(async () => !(await b.api.getComputers({})).peers.length);
    expect(await failure(a.api.getThread({ threadId: thread }))).toContain("no longer linked");
    expect(await failure(b.api.getThread({ threadId: `${id()}~${nodeRef(aNode)}` }))).toContain("no longer linked");
    expect((await a.api.getOverview({})).workers.some((w) => w.nodeId)).toBe(false);
    // B still has its old key and A's certificate; A only answers Unlinked and serves nothing.
    const frames = new AsyncChannel<link.LinkFrame>();
    frames.push(create(link.LinkFrameSchema, { body: { case: "hello", value: lb.hello() } }));
    frames.push(
      create(link.LinkFrameSchema, {
        body: { case: "remoteRequest", value: { callId: 1n, method: "GetOverview", payload: new Uint8Array() } },
      }),
    );
    const received: string[] = [];

    try {
      for await (const frame of linkClient(la.addresses[0]!, la.identity.certificate, lb.identity).connect(frames, {
        timeoutMs: 3000,
      }))
        received.push(frame.body.case ?? "");
    } catch {
      /* closed */
    } finally {
      frames.close();
    }

    expect(received).toEqual(["unlinked"]);
  }, 25_000);
});
