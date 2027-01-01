import { expect, test } from "bun:test";
import { create, equals } from "@bufbuild/protobuf";
import { AgentTool, PermissionMode, Provider, RunAgentToolSchema, ui } from "@canopy/contracts";
import { BROWSER_MASKS_LOST } from "@canopy/domain/agent-tool-settings";
import { qualifyId } from "@canopy/domain/computers";
import { AGENT_BROWSER_RESUME_CAPABILITY, AGENT_BROWSER_RESET_CAPABILITY } from "@canopy/domain/release/protocol";
import { GatewayStore } from "@canopy/gateway/store";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { setModules } from "./support/module-settings.ts";
import { snapshot } from "./support/thread-move.ts";

const tool = AgentTool.BROWSER;
const capability = "agent_browser_handoff_v3";
const returnInput = [{ kind: "return-browser" }];

const turns = (gw: ScriptedTestGateway, id: string) =>
  gw.runtime.runPromise(GatewayStore.use((store) => store.turnsOf(id)));

async function prepare(gw: ScriptedTestGateway) {
  const { api, worker, workerId } = gw;
  worker.link.send({
    case: "agentToolsReport",
    value: { tools: [{ tool, installed: true, ready: true, version: "0.43.0" }] },
  });

  const ready = await eventually(
    async () => (await api.getOverview({})).workers.find((w) => w.id === workerId)?.agentTools[0]?.tool?.ready,
    Boolean,
  );

  expect(ready).toBe(true);
  await api.setAgentToolEnabled({ workerId, tool, enabled: true });
  const projectId = (await api.createProject({ name: "Browser Preview" })).project!.id;
  const workspaceId = (await api.createWorkspace({ projectId, workerId, rootPath: "/repo" })).workspace!.id;
  worker.holdTurns = true;

  const start = async (permissionMode?: PermissionMode) =>
    (
      await api.createThread({
        projectId,
        workspaceId,
        provider: Provider.CODEX,
        initialMessage: "Review cart",
        ...(permissionMode !== undefined && { permissionMode }),
      })
    ).thread!.id;

  return start;
}

async function ask(gw: ScriptedTestGateway, threadId: string) {
  const first = await eventually(
    () => turns(gw, threadId),
    (rows) => rows[0]?.status === "running",
  );

  expect(first[0]?.status).toBe("running");
  const turnId = first[0]!.id;

  const request = await gw.worker.callTool({
    threadId,
    turnId,
    tool: "ask_user",
    args: {
      browser_handoff: true,
      wait: false,
      questions: [
        {
          id: "browser",
          kind: "single_choice",
          header: "Browser",
          question: "Check the seller and total.",
          options: [{ label: "Return control" }],
        },
      ],
    },
  });

  expect(request.isError).toBe(false);
  gw.worker.finish(threadId, turnId);

  const completed = await eventually(
    () => turns(gw, threadId),
    (rows) => rows[0]?.status === "completed",
  );

  expect(completed[0]?.status).toBe("completed");

  return request.callId;
}

function watch(gw: ScriptedTestGateway, threadId: string, browserHandoffId: string) {
  return gw.api
    .watchAgentPreview({ threadId, scope: { tool }, browserHandoffId }, { timeoutMs: 8000 })
    [Symbol.asyncIterator]();
}

function previewWorker(gw: ScriptedTestGateway) {
  gw.worker.previewHandler = ({ kind }) => {
    if (kind.case !== "start") return;
    const { previewId, browserHandoffId } = kind.value;
    gw.worker.link.send({ case: "agentPreview", value: { previewId, browserHandoffId, state: "ready" } });
  };
}

test("only owner takeovers and admitted snapshots share the mask key of a thread", async () => {
  const gw = await startScriptedSqliteTestGateway({
    worker: {
      hello: {
        capabilities: [
          "agent_tools_v1",
          "agent_preview_v1",
          capability,
          "agent_browser_masks_v1",
          AGENT_BROWSER_RESUME_CAPABILITY,
        ],
      },
    },
  });

  try {
    const start = await prepare(gw);
    const thread = await start();
    const request = await ask(gw, thread);
    previewWorker(gw);

    const keyFor = async (threadId: string, handoff: string) => {
      const active = watch(gw, threadId, handoff);
      const { previewId } = (await active.next()).value;
      await active.return?.();

      const command = gw.worker.previewCommands.find(
        ({ kind }) => kind.case === "start" && kind.value.previewId === previewId,
      );

      if (command?.kind.case !== "start") throw new Error("Missing preview start");

      return Buffer.from(command.kind.value.browserMaskKey);
    };

    expect((await keyFor(thread, "")).length).toBe(0);
    const key = await keyFor(thread, request);
    expect(key.length).toBe(32);
    expect(key.equals(gw.secretsKey)).toBe(false);
    expect(key.equals(await keyFor(thread, "manual"))).toBe(true);
    const threadId = await start(PermissionMode.FULL_AUTO);
    const second = await keyFor(threadId, "manual");
    expect(key.equals(second)).toBe(false);

    const running = await eventually(
      () => turns(gw, threadId),
      (rows) => rows[0]?.status === "running",
    );

    expect(running[0]?.status).toBe("running");

    const authorize = (name: string, session = threadId) =>
      gw.worker.callTool({
        threadId,
        turnId: running[0]!.id,
        tool: "authorize_local_automation",
        args: { tool, name, arguments: JSON.stringify({ session }) },
        expiresAt: new Date(Date.now() + 10_000),
      });

    const admitted = await authorize("agent_browser_snapshot");
    expect(admitted.isError).toBe(false);
    expect(admitted.content === "allowed" && !admitted.resultJson).toBe(true);
    expect(second.equals(admitted.browserMaskKey ?? new Uint8Array())).toBe(true);
    expect((await authorize("agent_browser_snapshot", thread)).browserMaskKey === undefined).toBe(true);
    expect((await authorize("agent_browser_open")).browserMaskKey === undefined).toBe(true);
    await gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool, enabled: false });
    const denied = await authorize("agent_browser_snapshot");
    expect(denied.isError).toBe(true);
    expect(denied.browserMaskKey === undefined).toBe(true);
  } finally {
    await gw.close();
  }
}, 15000);

test("a blocked return survives newer preview updates, leaves the request open and allows a retry", async () => {
  const gw = await startScriptedSqliteTestGateway({
    worker: { hello: { capabilities: ["agent_tools_v1", "agent_preview_v1", capability] } },
  });

  const abort = new AbortController();

  try {
    const start = await prepare(gw);
    const threadId = await start();
    const browserHandoffId = await ask(gw, threadId);
    previewWorker(gw);

    // Pause the consumer directly at the gateway's stream boundary. The UI transport buffers ahead.
    const request = create(ui.WatchAgentPreviewRequestSchema, { threadId, scope: { tool }, browserHandoffId });
    const stream = gw.core.agentPreviews.watch(request, abort.signal)[Symbol.asyncIterator]();
    const previewId = (await stream.next()).value!.previewId;
    const control = { previewId, browserHandoffId };
    const input = { threadId, previewId, inputs: returnInput };
    await gw.api.sendAgentPreviewInput(input);
    gw.worker.link.send({
      case: "agentPreview",
      value: { ...control, state: "return-blocked", detail: "Synthetic worker diagnostic" },
    });
    gw.worker.link.send({
      case: "agentPreview",
      value: {
        ...control,
        state: "frame",
        frameId: 1n,
        targetId: "old",
        mimeType: "image/png",
        width: 1,
        height: 1,
        data: new Uint8Array([1]),
      },
    });
    gw.worker.link.send({ case: "agentPreview", value: { ...control, state: "ready", targetId: "new" } });

    // The automatic ACK for the superseded frame proves the gateway processed the later tab change.
    const discarded = await eventually(
      async () =>
        gw.worker.previewCommands.some(
          ({ kind }) => kind.case === "ack" && kind.value.previewId === previewId && kind.value.frameId === 1n,
        ),
      Boolean,
    );

    expect(discarded).toBe(true);
    expect(await failure(gw.api.sendAgentPreviewInput(input))).toContain("confirm control");
    const blocked = (await stream.next()).value!;
    expect(blocked).toMatchObject({ ...control, state: "return-blocked", browserReturned: false, frameId: 0n });
    expect(blocked.detail).toContain("private forms");
    expect(blocked.detail).not.toContain("Synthetic worker diagnostic");
    expect(blocked.data.byteLength).toBe(0);
    expect((await stream.next()).value).toMatchObject({ state: "ready", targetId: "new" });
    expect(await turns(gw, threadId)).toHaveLength(1);
    await gw.api.sendAgentPreviewInput({ threadId, previewId, inputs: [{ kind: "close-tab", text: "t2" }] });
    await gw.api.sendAgentPreviewInput({ threadId, previewId, inputs: [{ kind: "key-down", key: "Tab" }] });
    await gw.api.sendAgentPreviewInput(input);

    const sent = await eventually(
      async () =>
        gw.worker.previewCommands.flatMap(({ kind }) =>
          kind.case === "input" && kind.value.previewId === previewId ? kind.value.inputs.map((i) => i.kind) : [],
        ),
      (kinds) => kinds.length >= 4,
    );

    expect(sent).toEqual(["return-browser", "close-tab", "key-down", "return-browser"]);
    gw.worker.link.send({ case: "agentPreview", value: { ...control, state: "closed", browserReturned: true } });
    expect((await stream.next()).value).toMatchObject({ ...control, state: "closed", browserReturned: true });
    expect((await stream.next()).done).toBe(true);

    const resumed = await eventually(
      () => turns(gw, threadId),
      (rows) => rows[1]?.status === "running",
    );

    expect(resumed).toHaveLength(2);
    expect(resumed[1]?.status).toBe("running");
    expect(resumed[1]?.input.text).toContain(browserHandoffId);
  } finally {
    abort.abort();
    await gw.close();
  }
}, 15000);

test("unsolicited or malformed blocked returns close the watch without releasing the browser", async () => {
  const gw = await startScriptedSqliteTestGateway({
    worker: { hello: { capabilities: ["agent_tools_v1", "agent_preview_v1", capability] } },
  });

  try {
    const start = await prepare(gw);
    const threadId = await start();
    const browserHandoffId = await ask(gw, threadId);
    previewWorker(gw);

    for (const invalid of [
      { unsolicited: true },
      { browserHandoffId: "" },
      { browserHandoffId: "manual" },
      { browserReturned: true },
      { data: new Uint8Array([1]) },
      { frameId: 1n },
    ]) {
      const active = watch(gw, threadId, browserHandoffId);
      const { previewId } = (await active.next()).value;
      const input = { threadId, previewId, inputs: returnInput };
      const { unsolicited, ...fields } = invalid;

      if (!unsolicited) await gw.api.sendAgentPreviewInput(input);
      gw.worker.link.send({
        case: "agentPreview",
        value: { previewId, browserHandoffId, state: "return-blocked", ...fields },
      });
      expect(await failure(active.next())).toContain("Invalid preview");
      expect(await failure(gw.api.sendAgentPreviewInput(input))).toContain("Preview unavailable");
    }

    const active = watch(gw, threadId, browserHandoffId);
    const { previewId } = (await active.next()).value;
    const control = { previewId, browserHandoffId };
    await gw.api.sendAgentPreviewInput({ threadId, previewId, inputs: returnInput });
    gw.worker.link.send({
      case: "agentPreview",
      value: { ...control, state: "return-blocked", detail: BROWSER_MASKS_LOST },
    });
    expect((await active.next()).value).toMatchObject({
      ...control,
      state: "return-blocked",
      browserReturned: false,
      detail: BROWSER_MASKS_LOST,
    });
    // A previous attempt cannot later release the browser after the worker already refused it.
    gw.worker.link.send({ case: "agentPreview", value: { ...control, state: "closed", browserReturned: true } });
    expect(await failure(active.next())).toContain("Invalid preview");
    expect(await turns(gw, threadId)).toHaveLength(1);
    const pending = watch(gw, threadId, browserHandoffId);
    expect((await pending.next()).value).toMatchObject({ state: "ready", browserHandoffId });
    await pending.return?.();
  } finally {
    await gw.close();
  }
}, 15000);

test("only an explicit browser return confirmed by the same live watch resumes the exact thread", async () => {
  const gw = await startScriptedSqliteTestGateway({
    worker: { hello: { capabilities: ["agent_tools_v1", "agent_preview_v1", capability] } },
  });

  try {
    const start = await prepare(gw);
    const threadId = await start();
    const browserHandoffId = await ask(gw, threadId);
    previewWorker(gw);
    expect(await failure(watch(gw, await start(), browserHandoffId).next())).toContain("no longer available");

    const closed = watch(gw, threadId, browserHandoffId);
    const old = (await closed.next()).value;
    expect(old.browserHandoffId).toBe(browserHandoffId);
    await closed.return?.();

    const stopped = await eventually(
      async () =>
        gw.worker.previewCommands.some(({ kind }) => kind.case === "stop" && kind.value.previewId === old.previewId),
      Boolean,
    );

    expect(stopped).toBe(true);

    const claimed = watch(gw, threadId, browserHandoffId);
    const { previewId } = (await claimed.next()).value;

    const returned = (id: string) =>
      gw.worker.link.send({
        case: "agentPreview",
        value: { previewId: id, browserHandoffId, browserReturned: true, state: "closed" },
      });

    returned(old.previewId);
    returned(previewId);
    expect(await failure(claimed.next())).toContain("Invalid preview");
    expect(await turns(gw, threadId)).toHaveLength(1);

    const active = watch(gw, threadId, browserHandoffId);
    const next = (await active.next()).value;
    const scope = { threadId, previewId: next.previewId };
    expect(
      await failure(
        gw.api.sendAgentPreviewInput({ ...scope, inputs: [...returnInput, { kind: "text", text: "late" }] }),
      ),
    ).toContain("separately");
    await gw.api.sendAgentPreviewInput({ ...scope, inputs: returnInput });
    expect(await failure(gw.api.sendAgentPreviewInput({ ...scope, inputs: returnInput }))).toContain("confirm control");

    const received = await eventually(
      async () =>
        gw.worker.previewCommands.some(
          ({ kind }) =>
            kind.case === "input" &&
            kind.value.previewId === scope.previewId &&
            kind.value.inputs[0]?.kind === "return-browser",
        ),
      Boolean,
    );

    expect(received).toBe(true);
    expect(await turns(gw, threadId)).toHaveLength(1);
    returned(scope.previewId);
    returned(scope.previewId);
    expect((await active.next()).value).toMatchObject({ state: "closed", browserReturned: true, browserHandoffId });
    expect((await active.next()).done).toBe(true);

    const resumed = await eventually(
      () => turns(gw, threadId),
      (rows) => rows[1]?.status === "running",
    );

    expect(resumed).toHaveLength(2);
    expect(resumed[1]?.status).toBe("running");
    expect(resumed[1]?.input.text).toContain(browserHandoffId);
    expect(await failure(watch(gw, threadId, browserHandoffId).next())).toContain("no longer available");
  } finally {
    await gw.close();
  }
}, 20000);

test("shared previews cannot return control and older workers cannot offer exclusive control", async () => {
  const gw = await startScriptedSqliteTestGateway({
    worker: { hello: { capabilities: ["agent_tools_v1", "agent_preview_v1", "agent_browser_handoff_v2"] } },
  });

  try {
    const start = await prepare(gw);
    const threadId = await start();
    previewWorker(gw);
    expect(await failure(watch(gw, threadId, "manual").next())).toContain("Update this worker");
    expect(await failure(gw.api.resetThreadBrowser({ threadId }))).toContain("Update this worker");
    expect(gw.worker.commands.some((command) => command.case === "runAgentTool")).toBe(false);
    expect(gw.worker.previewCommands).toHaveLength(0);
    const ordinary = watch(gw, threadId, "");
    const { previewId } = (await ordinary.next()).value;
    expect(await failure(gw.api.sendAgentPreviewInput({ threadId, previewId, inputs: returnInput }))).toContain(
      "Take control",
    );
    gw.worker.link.send({ case: "agentPreview", value: { previewId, state: "return-blocked" } });
    expect(await failure(ordinary.next())).toContain("Invalid preview");
  } finally {
    await gw.close();
  }
}, 15000);

const resetGateway = () =>
  startScriptedSqliteTestGateway({
    worker: {
      hello: { capabilities: ["agent_tools_v1", "agent_preview_v1", capability, AGENT_BROWSER_RESET_CAPABILITY] },
    },
  });

test("owner browser reset survives preview closure without answering the pending question or resuming", async () => {
  const gw = await resetGateway();
  const { api, worker } = gw;

  try {
    const start = await prepare(gw);
    const threadId = await start();
    const browserHandoffId = await ask(gw, threadId);
    const operation = "reset-browser";
    const token = crypto.randomUUID();
    const expected = (value: string) => create(RunAgentToolSchema, { tool, session: threadId, operation, value });
    const sent = () => worker.commands.flatMap((c) => (c.case === "runAgentTool" ? [c.value] : []));

    expect(await failure(api.runAgentTool({ workerId: gw.workerId, operation: expected(token) }))).toContain(
      "unsupported automation operation",
    );
    expect(await failure(api.resetThreadBrowser({ threadId, token: "invalid" }))).toContain("Invalid browser reset");
    expect(sent()).toHaveLength(0);

    previewWorker(gw);
    const stream = watch(gw, threadId, browserHandoffId);
    const { previewId } = (await stream.next()).value;
    worker.handlers.set("runAgentTool", (_, reply) => reply(true, { agentTool: { operation, text: token } }));
    const offered = await api.resetThreadBrowser({ threadId });
    expect(offered.token === token).toBe(true);
    expect(equals(RunAgentToolSchema, sent()[0]!, expected(""))).toBe(true);

    let finish: (() => void) | undefined;
    worker.handlers.set("runAgentTool", (_, reply) => {
      finish = () => reply(true, { agentTool: { operation } });
      worker.link.send({ case: "agentPreview", value: { previewId, browserHandoffId, state: "closed" } });
    });
    const reset = api.resetThreadBrowser({ threadId, token: offered.token });

    try {
      expect((await stream.next()).value).toMatchObject({ state: "closed", browserReturned: false });
      expect((await stream.next()).done).toBe(true);
    } finally {
      finish?.();
    }

    expect((await reset).token).toBe("");
    expect(sent()).toHaveLength(2);
    expect(equals(RunAgentToolSchema, sent()[1]!, expected(token))).toBe(true);
    const state = await snapshot(gw, threadId);
    expect(state.interactions.some((q) => q.requestId === browserHandoffId && q.status === "pending")).toBe(true);
    expect(state.thread?.archivedAt).toBeUndefined();
    expect(await turns(gw, threadId)).toHaveLength(1);
    expect(worker.previewCommands.some(({ kind }) => kind.case === "input")).toBe(false);

    worker.handlers.set("runAgentTool", () => worker.link.close());
    expect(await failure(api.resetThreadBrowser({ threadId }))).toContain("Could not confirm");

    const disconnected = await eventually(async () => !gw.core.link.connections.get(gw.workerId)?.isOpen, Boolean);

    expect(disconnected).toBe(true);
    expect(await failure(api.resetThreadBrowser({ threadId, token }))).toContain("Reconnect");

    const queued = await gw.core.linkedAgents.query<{ id: string }>(
      "SELECT id FROM worker_commands WHERE worker_id=$1 AND kind='runAgentTool'",
      [gw.workerId],
    );

    expect(queued).toHaveLength(0);
  } finally {
    await gw.close();
  }
}, 15000);

test("browser reset rejects stale grants, inactive and linked threads, and untrusted worker responses", async () => {
  const gw = await resetGateway();
  const { worker, api, workerId } = gw;

  try {
    const start = await prepare(gw);
    const threadId = await start();
    await ask(gw, threadId);
    const operation = "reset-browser";
    const token = crypto.randomUUID();
    const reset = () => api.resetThreadBrowser({ threadId, token });
    const enable = (enabled: boolean) => api.setAgentToolEnabled({ workerId, tool, enabled });
    const sent = () => worker.commands.filter((c) => c.case === "runAgentTool").length;
    const remote = qualifyId(threadId, "0123456789abcdef0123456789abcdef");
    expect(await failure(api.resetThreadBrowser({ threadId: remote, token }))).toContain("another computer");
    await enable(false);
    expect(await failure(reset())).toContain("enable this automation tool");
    await enable(true);
    await setModules(gw, "bots");
    expect(await failure(reset())).toContain("Enable Threads");
    await setModules(gw, "threads", "bots");
    expect(sent()).toBe(0);

    worker.handlers.set("runAgentTool", (_, reply) => reply(true, { agentTool: { operation } }));
    expect((await api.resetThreadBrowser({ threadId })).token).toBe("");

    for (const agentTool of [
      { operation: "snapshot", text: token },
      { operation, text: "Synthetic diagnostic" },
      { operation, text: token, truncated: true },
    ]) {
      worker.handlers.set("runAgentTool", (_, reply) => reply(true, { agentTool }));
      expect(await failure(api.resetThreadBrowser({ threadId }))).toContain("Browser reset unavailable");
    }

    worker.handlers.set("runAgentTool", (_, reply) => reply(true, { agentTool: { operation, text: token } }));
    expect(await failure(reset())).toContain("Browser reset unavailable");
    worker.handlers.set("runAgentTool", (_, reply) => reply(false, { errorMessage: token }));
    const refused = await failure(reset());
    expect(refused.includes(token)).toBe(false);
    expect(refused).toContain("Browser reset unavailable");

    let deliver: (() => void) | undefined;
    worker.handlers.set("runAgentTool", (_, reply) => {
      deliver = () => reply(true, { agentTool: { operation, text: token } });
    });
    const pending = failure(api.resetThreadBrowser({ threadId }));

    try {
      expect(await eventually(async () => !!deliver, Boolean)).toBe(true);
      await enable(false);
      await enable(true);
    } finally {
      deliver?.();
    }

    expect(await pending).toContain("Browser access changed");
    await api.setThreadArchived({ threadId, archived: true });
    const before = sent();
    expect(await failure(reset())).toContain("active thread");
    expect(sent()).toBe(before);
  } finally {
    await gw.close();
  }
}, 15000);

test("manual control never answers a card and revoking Browser stops both input and continuation", async () => {
  const gw = await startScriptedSqliteTestGateway({
    worker: { hello: { capabilities: ["agent_tools_v1", "agent_preview_v1", capability] } },
  });

  try {
    const start = await prepare(gw);
    const threadId = await start();
    const browserHandoffId = await ask(gw, threadId);
    previewWorker(gw);
    const manual = watch(gw, threadId, "manual");
    const { previewId } = (await manual.next()).value;
    await gw.api.sendAgentPreviewInput({ threadId, previewId, inputs: returnInput });
    gw.worker.link.send({
      case: "agentPreview",
      value: { previewId, state: "return-blocked", browserHandoffId: "manual" },
    });
    expect((await manual.next()).value).toMatchObject({
      previewId,
      state: "return-blocked",
      browserHandoffId: "manual",
      browserReturned: false,
    });
    await gw.api.sendAgentPreviewInput({ threadId, previewId, inputs: returnInput });
    gw.worker.link.send({
      case: "agentPreview",
      value: { previewId, state: "closed", browserReturned: true, browserHandoffId: "manual" },
    });
    expect((await manual.next()).value).toMatchObject({ browserReturned: true });
    expect((await manual.next()).done).toBe(true);
    expect(await turns(gw, threadId)).toHaveLength(1);

    const opened = watch(gw, threadId, browserHandoffId);
    const stream = (await opened.next()).value;
    await gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool, enabled: false });
    expect(await failure(opened.next())).toContain("enable this automation tool");
    const input = { threadId, previewId: stream.previewId, inputs: returnInput };
    expect(await failure(gw.api.sendAgentPreviewInput(input))).toContain("Preview unavailable");
    gw.worker.link.send({
      case: "agentPreview",
      value: { previewId: stream.previewId, state: "closed", browserReturned: true, browserHandoffId },
    });
    await gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool, enabled: true });
    const retry = watch(gw, threadId, browserHandoffId);
    const reopened = (await retry.next()).value;
    expect(reopened).toMatchObject({ browserHandoffId, state: "ready" });

    // The owner can revoke access after pressing Return but before the worker confirms it.
    await gw.api.sendAgentPreviewInput({ threadId, previewId: reopened.previewId, inputs: returnInput });
    await gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool, enabled: false });
    gw.worker.link.send({
      case: "agentPreview",
      value: { previewId: reopened.previewId, state: "closed", browserReturned: true, browserHandoffId },
    });
    expect(await failure(retry.next())).toContain("enable this automation tool");
    await gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool, enabled: true });
    const pending = watch(gw, threadId, browserHandoffId);
    expect((await pending.next()).value).toMatchObject({ browserHandoffId, state: "ready" });
    await pending.return?.();
    expect(await turns(gw, threadId)).toHaveLength(1);
  } finally {
    await gw.close();
  }
}, 15000);
