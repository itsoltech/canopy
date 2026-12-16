import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { InteractionKind, PermissionMode, Provider, TurnOutcome } from "@canopy/contracts";
import type { Action, ThreadTrigger } from "@canopy/domain/automations";
import { GatewayStore } from "@canopy/gateway/store";
import { tempDirs } from "@canopy/testing";
import { SqlClient } from "effect/sql";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { openScriptedSqliteTestGateway, startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const tempDir = tempDirs();

async function project(gw: ScriptedTestGateway, name: string) {
  const projectId = (await gw.api.createProject({ name })).project!.id;

  const workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo/" + name }))
    .workspace!.id;

  return {
    projectId,
    async thread(title: string) {
      const { thread } = await gw.api.createThread({
        projectId,
        workspaceId,
        title,
        provider: Provider.CODEX,
        permissionMode: PermissionMode.ASK,
      });

      return thread!.id;
    },
  };
}

function enable(gw: ScriptedTestGateway, projectId: string, event: ThreadTrigger["event"], action: Action) {
  const trigger: ThreadTrigger = { kind: "thread", projectId, event };

  return gw.api.saveAutomation({
    name: event,
    enabled: true,
    graphJson: JSON.stringify({
      version: 1,
      nodes: [
        { id: "watch", x: 0, y: 0, step: trigger },
        { id: "act", x: 0, y: 150, step: action },
      ],
      links: [{ from: "watch", port: "next", to: "act" }],
    }),
  });
}

async function waitTurn(gw: ScriptedTestGateway, threadId: string, index: number, status: string) {
  const row = await eventually(
    async () => (await gw.runtime.runPromise(GatewayStore.use((store) => store.turnsOf(threadId))))[index],
    // The poll leaves the current millisecond for the next page.
    (turn) => turn?.status === status && (!turn.completed_at || turn.completed_at.getTime() < Date.now()),
  );

  expect(row?.status).toBe(status);

  return row!.id;
}

test("a completion messages its own active thread once and the automatic reply cannot restart the flow", async () => {
  const file = join(tempDir("canopy-thread-events-"), "gateway.sqlite");
  const key = randomBytes(32);
  const gw = await openScriptedSqliteTestGateway(file, key, {});
  let due: string;
  let threadId: string;

  try {
    const source = await project(gw, "Source");
    threadId = await source.thread("Release");
    await gw.api.sendMessage({ threadId, text: "Before activation" });
    await waitTurn(gw, threadId, 0, "completed");

    const saved = await enable(gw, source.projectId, "completed", {
      kind: "message",
      threadId: "$source",
      prompt: "Check {{title}} {{status}} {{threadId}}",
    });

    const archived = await source.thread("Archived");
    const outside = await (await project(gw, "Other")).thread("Other");
    await gw.api.sendMessage({ threadId: archived, text: "Archive me" });
    await gw.api.sendMessage({ threadId: outside, text: "Other project" });
    await gw.api.sendMessage({ threadId, text: "After activation" });
    await waitTurn(gw, archived, 0, "completed");
    await waitTurn(gw, outside, 0, "completed");
    await waitTurn(gw, threadId, 1, "completed");
    await gw.api.setThreadArchived({ threadId: archived, archived: true });

    const { eventsJson } = await gw.api.listAutomationSamples({
      triggerJson: JSON.stringify({ kind: "thread", projectId: source.projectId, event: "approvalRequested" }),
    });

    expect(eventsJson).toHaveLength(1);
    expect(JSON.parse(eventsJson[0]!)).toMatchObject({
      provider: "canopy",
      event: "approvalRequested",
      threadId,
      title: "Release",
      state: "idle",
      status: "pending",
    });

    await gw.core.automations.tick(new Date(saved.nextRunAt));
    const automatic = await waitTurn(gw, threadId, 2, "completed");
    const [flow] = (await gw.api.listAutomations({})).automations;
    expect(flow!.runs).toHaveLength(1);
    expect(flow!.runs[0]).toMatchObject({
      status: "Completed",
      steps: [expect.objectContaining({ turnId: automatic, turnOrdinal: 3 })],
      threadIds: [threadId],
      event: "canopy " + threadId + " completed",
    });
    expect(gw.worker.inputs.get(threadId)?.at(-1)).toEndWith("Check Release completed " + threadId);
    await gw.api.setThreadArchived({ threadId: archived, archived: false });
    due = flow!.nextRunAt;
  } finally {
    await gw.close();
  }

  const restarted = await openScriptedSqliteTestGateway(file, key, { worker: { resumeJournal: true } }, gw);

  try {
    await restarted.core.automations.tick(new Date(due));
    const [flow] = (await restarted.api.listAutomations({})).automations;
    expect(flow!.runs).toHaveLength(1);
    await restarted.api.sendMessage({ threadId, text: "After restart" });
    await waitTurn(restarted, threadId, 3, "completed");
    const [original] = (await restarted.api.listAutomations({})).automations;
    expect(original!.runs[0]!.steps[0]!.detail).toEndWith("Check Release completed " + threadId);
    await restarted.core.automations.tick(new Date(flow!.nextRunAt));
    const [next] = (await restarted.api.listAutomations({})).automations;
    expect(next!.runs).toHaveLength(2);
    await waitTurn(restarted, threadId, 4, "completed");

    // A pre-upgrade record has no request ID. Never attribute either reply to it.
    await restarted.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE automation_runs SET status='Completed', detail='Send message'
        WHERE id=${original!.runs[0]!.id}`,
      ),
    );
    const [mixed] = (await restarted.api.listAutomations({})).automations;
    expect(mixed!.runs[1]).toMatchObject({ status: "Sent", detail: "Send message", threadIds: [threadId], steps: [] });
    expect(mixed!.runs[0]!.status).toBe("Completed");
  } finally {
    await restarted.close();
  }
}, 30_000);

test("thread flows page pending approvals and retain each outcome when a newer turn starts", async () => {
  const gw = await startScriptedSqliteTestGateway();

  try {
    const { projectId, thread } = await project(gw, "Permissions");
    const threadId = await thread("Inspect");
    const rename = { kind: "rename", threadId: "$source", title: "{{status}}" } as const;
    await enable(gw, projectId, "failed", rename);
    await enable(gw, projectId, "interrupted", rename);
    const saved = await enable(gw, projectId, "approvalRequested", rename);
    gw.worker.holdTurns = true;
    await gw.api.sendMessage({ threadId, text: "Review files" });
    const turnId = await waitTurn(gw, threadId, 0, "running");
    const requests = Array.from({ length: 12 }, () => Bun.randomUUIDv7());

    for (const requestId of requests) {
      gw.worker.link.send({
        case: "interactionRequest",
        value: {
          threadId,
          turnId,
          requestId,
          kind: InteractionKind.PERMISSION,
          toolName: "shell",
          requestJson: '{"command":"ls"}',
        },
      });
    }

    expect(
      await eventually(
        async () => (await gw.api.getThread({ threadId })).thread?.pendingInteractions,
        (count) => count === 12,
      ),
    ).toBe(12);
    await gw.api.answerInteraction({ requestId: requests[0]!, allow: false });
    const read = async () => (await gw.api.listAutomations({})).automations;
    const approvals = async () => (await read()).find((flow) => flow.id === saved.id)!;
    await gw.core.automations.tick(new Date(saved.nextRunAt));
    const first = await approvals();
    expect(first.runs).toHaveLength(10);
    expect((await gw.api.getThread({ threadId })).thread?.title).toBe("pending");
    await gw.core.automations.tick(new Date(first.nextRunAt));
    const second = await approvals();
    expect(second.runs).toHaveLength(11);
    await gw.core.automations.tick(new Date(second.nextRunAt));
    const third = await approvals();
    expect(third.runs).toHaveLength(11);

    gw.worker.emit(threadId, turnId, { case: "turnFinished", value: { outcome: TurnOutcome.FAILED } });
    await waitTurn(gw, threadId, 0, "failed");
    await gw.api.sendMessage({ threadId, text: "Try again" });
    const retry = await waitTurn(gw, threadId, 1, "running");
    gw.worker.emit(threadId, retry, { case: "turnFinished", value: { outcome: TurnOutcome.INTERRUPTED } });
    await waitTurn(gw, threadId, 1, "interrupted");
    await gw.core.automations.tick(new Date(third.nextRunAt));
    const flows = await read();

    for (const name of ["failed", "interrupted"]) {
      const runs = flows.find((flow) => flow.name === name)!.runs;
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({
        status: "Completed",
        threadIds: [threadId],
        event: "canopy " + threadId + " " + name,
      });
    }
  } finally {
    await gw.close();
  }
}, 30_000);

test("Runs follows only its two queued turns through approval, partial failure and thread deletion", async () => {
  const gw = await startScriptedSqliteTestGateway();

  try {
    const threadId = await (await project(gw, "Delivery")).thread("Report");
    gw.worker.holdTurns = true;
    await gw.api.sendMessage({ threadId, text: "Other work" });
    const earlier = await waitTurn(gw, threadId, 0, "running");

    const saved = await gw.api.saveAutomation({
      name: "Reports",
      enabled: true,
      graphJson: JSON.stringify({
        version: 1,
        nodes: [
          { id: "start", x: 0, y: 0, step: { kind: "manual" } },
          { id: "a", x: 0, y: 150, step: { kind: "message", threadId, prompt: "Prepare" } },
          { id: "b", x: 0, y: 300, step: { kind: "message", threadId, prompt: "Publish" } },
        ],
        links: [
          { from: "start", to: "a", port: "next" },
          { from: "a", to: "b", port: "next" },
        ],
      }),
    });

    const read = async () => (await gw.api.listAutomations({})).automations[0]!.runs[0]!;
    const queued = (await gw.api.runAutomation({ id: saved.id, revision: saved.revision })).runs[0]!;
    expect(queued.status).toBe("Queued");
    expect(queued.steps.map((s) => s.status)).toEqual(["Queued", "Queued"]);
    gw.worker.finish(threadId, earlier, "Previous answer");
    const first = await waitTurn(gw, threadId, 1, "running");
    expect((await read()).status).toBe("Running");
    const requestId = Bun.randomUUIDv7();
    gw.worker.link.send({
      case: "interactionRequest",
      value: {
        threadId,
        turnId: first,
        requestId,
        kind: InteractionKind.PERMISSION,
        toolName: "shell",
        requestJson: '{"command":"ls"}',
      },
    });
    const pending = await eventually(read, (run) => run.status === "Needs approval");
    expect(pending.status).toBe("Needs approval");
    expect(pending.steps[0]).toMatchObject({ status: "Needs approval", turnId: first, detail: "" });
    await gw.api.answerInteraction({ requestId, allow: true });
    expect((await read()).status).toBe("Running");
    gw.worker.finish(threadId, first, "Prepared report");
    const second = await waitTurn(gw, threadId, 2, "running");
    gw.worker.link.send({
      case: "interactionRequest",
      value: {
        threadId,
        turnId: second,
        requestId: Bun.randomUUIDv7(),
        kind: InteractionKind.QUESTION,
        toolName: "request_user_input",
        requestJson: "{}",
      },
    });
    const question = await eventually(read, (run) => run.status === "Needs input");
    expect(question.status).toBe("Needs input");
    expect(question.steps[1]).toMatchObject({ status: "Needs input", turnId: second });
    gw.worker.emit(threadId, second, { case: "turnFinished", value: { outcome: TurnOutcome.FAILED } });
    await waitTurn(gw, threadId, 2, "failed");
    await gw.api.sendMessage({ threadId, text: "Another task" });
    const later = await waitTurn(gw, threadId, 3, "running");
    gw.worker.finish(threadId, later, "Unrelated answer");
    await waitTurn(gw, threadId, 3, "completed");
    const partial = await read();
    expect(partial.status).toBe("Partially completed");
    expect(partial.threadIds).toEqual([threadId]);
    expect(partial.steps[0]).toMatchObject({
      status: "Completed",
      turnId: first,
      itemId: `msg-${first}`,
      detail: "Prepared report",
    });
    expect(partial.steps[1]).toMatchObject({ status: "Failed", turnId: second, detail: "" });

    const modules = async (enabled: string[]) => {
      const { user } = await gw.api.getSettings({});
      await gw.api.updateUserSettings({ expectedVersion: user!.version, modules: { enabled } });
    };

    await modules(["bots"]);
    expect((await read()).steps[0]).toMatchObject({ threadId: "", turnId: "", itemId: "", detail: "" });
    await modules(["threads", "bots"]);
    expect((await read()).steps[0]!.detail).toBe("Prepared report");
    await gw.api.deleteThread({ threadId });
    const hidden = await read();
    expect(hidden.status).toBe("Result unavailable");
    expect(hidden.threadIds).toEqual([]);
    expect(hidden.steps[0]).toMatchObject({ threadId: "", turnId: "", itemId: "", detail: "" });
    expect(hidden.detail).not.toContain("Prepared report");
  } finally {
    await gw.close();
  }
}, 30_000);
