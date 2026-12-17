import { describe, expect, test } from "bun:test";
import { SqlClient } from "effect/sql";
import { eventually, watchUntil } from "./support/gateway.ts";
import { botsSuite, lastInput, reply, tool } from "./support/bots.ts";

describe("private answers to asynchronous delegated questions", () => {
  const { suite, add, send, read, restart } = botsSuite({ database: "sqlite" });

  const query = <R extends object>(statement: string, ...args: string[]) =>
    suite.gw.runtime.runPromise(SqlClient.SqlClient.use((sql) => sql.unsafe<R>(statement, args)));

  const question = "Repeat failed checks for #1902 once?";
  const options = ["Only failed checks for #1902", "No, leave the checks alone"];
  const choice = options[0]!;

  async function ask(policy: string) {
    const { id } = await add("CI " + Bun.randomUUIDv7().slice(-10), { approvalPolicy: policy });
    const title = "Review " + id;
    const request = Bun.randomUUIDv7();
    const reports: string[][] = [];
    suite.model = async (input) => {
      if (input.turn?.bot_id === id && input.turn.client_request_id.startsWith("thread:"))
        reports.push(input.tools.map((t) => t.name));

      if (input.messages.at(-1)?.role === "tool") return reply("Recorded.");

      if (lastInput(input) === title)
        return tool("start_thread", {
          title,
          project_id: suite.projectId,
          workspace_id: suite.workspaceId,
          provider: "codex",
          provider_instance: "bots-test",
          prompt: title,
        });

      if (input.turn?.client_request_id.endsWith(":" + request))
        return tool("ask_user", { questions: [{ question: "Try the build again?", options }] });

      return reply("Seen.");
    };

    const worker = suite.currentWorker;
    worker.holdTurns = true;
    await send(id, title);

    const [target] = await eventually(
      () =>
        query<{ threadId: string; turnId: string }>(
          'SELECT u.thread_id AS "threadId",u.id AS "turnId" FROM turns u JOIN threads t ON t.id=u.thread_id WHERE t.title=? AND u.status=\'running\'',
          title,
        ),
      (rows) => rows.length === 1,
    );

    if (!target) throw new Error("Missing delegation");

    const result = await worker.callTool({
      ...target,
      tool: "ask_user",
      callId: request,
      args: {
        wait: false,
        questions: [
          {
            id: "retry",
            header: "Checks",
            kind: "single_choice",
            question,
            options: options.map((label) => ({ label })),
          },
        ],
      },
    });

    expect(result.isError).toBe(false);

    const pending = (kind: string) =>
      eventually(
        async () => (await read(id)).approvals.find((a) => a.kind === kind && a.status === "pending"),
        Boolean,
      );

    const card = await pending("question");
    expect(card?.parked).toBe(true);
    expect(card?.questions[0]?.question).toBe(question);
    expect(card?.expiresAt).toBeUndefined();
    const answer = { approvalId: card!.id, approve: true, answer: "1. " + question + "\n" + choice };

    const state = async () =>
      (
        await query<{ status: string; answer_turn_id: string | null; answer_steer_id: string | null }>(
          "SELECT status,answer_turn_id,answer_steer_id FROM interaction_requests WHERE id=?",
          request,
        )
      )[0]!;

    return { id, pending, answer, state, worker, request, reports, ...target };
  }

  test("full access routes only the selected label to the active turn", async () => {
    const task = await ask("full_access");
    const direct = { ...task.answer, answer: choice };
    await suite.gw.api.answerBotApproval(direct);
    const row = await eventually(task.state, (r) => !!r.answer_steer_id);
    expect(row.status).toBe("answered");
    expect(row.answer_turn_id).toBeNull();
    expect(await eventually(async () => task.worker.steered.get(row.answer_steer_id!), Boolean)).toContain(choice);
    expect(await receipt(task.id, task.answer.approvalId)).toContain('"delivery":"delivered"');
    const [update] = await watchUntil(suite.gw.api, task.threadId, (updates) => updates.length > 0);
    const snapshot = update?.change.case === "snapshot" ? update.change.value : undefined;
    expect(snapshot?.steers.find((s) => s.id === row.answer_steer_id)).toMatchObject({
      sourceKind: "answer",
      sender: { botId: task.id },
    });
    expect((await read(task.id)).approvals.filter((a) => a.kind === "approval")).toHaveLength(0);
    task.worker.finish(task.threadId, task.turnId, "Got it.");
    expect(await eventually(async () => task.reports[0], Boolean)).toContain("read_thread");
  }, 20_000);

  async function receipt(id: string, card: string) {
    const status = await eventually(
      async () =>
        (
          await query<{ input: string }>(
            "SELECT input FROM bot_turns WHERE bot_id=? AND client_request_id=? AND status='completed'",
            id,
            "parked:" + card,
          )
        )[0],
      Boolean,
    );

    return status?.input;
  }

  test("declining the forwarding proposal keeps the original request pending", async () => {
    const task = await ask("full_auto");
    await suite.gw.api.answerBotApproval(task.answer);
    const proposal = await task.pending("approval");
    expect(proposal?.prompt).toContain(choice);
    await suite.gw.api.answerBotApproval({ approvalId: proposal!.id, approve: false });
    expect(await receipt(task.id, proposal!.id)).toContain('"delivery":"not_sent"');
    expect((await task.state()).status).toBe("pending");
    expect((await read(task.id)).approvals.some((a) => a.status === "pending")).toBe(false);
    task.worker.finish(task.threadId, task.turnId, "Not sent.");
  }, 20000);

  test("a correction isn't interpreted as a choice even with full access", async () => {
    const task = await ask("full_access");
    await suite.gw.api.answerBotApproval({ ...task.answer, answer: choice + " but only for #1900" });
    expect(await receipt(task.id, task.answer.approvalId)).toContain('"delivery":"not_sent"');
    expect((await task.state()).status).toBe("pending");
    expect((await read(task.id)).approvals.some((a) => a.status === "pending")).toBe(false);
    task.worker.finish(task.threadId, task.turnId, "Not sent.");
  }, 20000);

  test("removing project access before the decision blocks forwarding even with full access", async () => {
    const task = await ask("full_access");
    const { bot } = await suite.gw.api.getBot({ botId: task.id });
    await suite.gw.api.updateBot({
      botId: task.id,
      configuration: { ...bot!.configuration!, projectScope: undefined },
      projectScope: { allProjects: false, projectIds: [] },
    });
    await suite.gw.api.answerBotApproval(task.answer);
    expect(await receipt(task.id, task.answer.approvalId)).toContain('"delivery":"not_sent"');
    expect((await task.state()).status).toBe("pending");
    task.worker.finish(task.threadId, task.turnId, "Done.");
  }, 20_000);

  test("a direct response in the thread wins over a later forwarding approval", async () => {
    const task = await ask("full_auto");
    await suite.gw.api.answerBotApproval(task.answer);
    const proposal = await task.pending("approval");
    expect(proposal?.prompt).toContain(choice);
    await suite.gw.api.answerInteraction({
      requestId: task.request,
      answerJson: JSON.stringify({ answers: [{ id: "retry", kind: "choice", labels: [options[1]] }] }),
    });
    await suite.gw.api.answerBotApproval({ approvalId: proposal!.id, approve: true });
    expect(await receipt(task.id, proposal!.id)).toContain('"delivery":"not_sent"');
    const steers = await query<{ input: string }>("SELECT input FROM turn_steers WHERE thread_id=?", task.threadId);
    expect(steers).toHaveLength(1);
    expect(steers[0]?.input).toContain(options[1]!);
    task.worker.finish(task.threadId, task.turnId, "Done.");
  }, 20000);

  test("a decision after completion survives restart and needs separate approval before resuming once", async () => {
    const task = await ask("full_auto");
    task.worker.finish(task.threadId, task.turnId, "Awaiting a decision.");
    expect(
      await eventually(
        async () => (await query<{ status: string }>("SELECT status FROM turns WHERE id=?", task.turnId))[0]?.status,
        (s) => s === "completed",
      ),
    ).toBe("completed");
    expect(await eventually(async () => task.reports[0], Boolean)).toEqual([]);
    await restart();
    suite.currentWorker.holdTurns = true;
    await suite.gw.api.answerBotApproval(task.answer);
    await suite.gw.api.answerBotApproval(task.answer);
    const proposal = await task.pending("approval");
    expect(proposal?.parked).toBe(true);
    expect(proposal?.prompt).toContain(choice);
    expect((await task.state()).status).toBe("pending");
    const approve = { approvalId: proposal!.id, approve: true };
    await suite.gw.api.answerBotApproval(approve);
    await suite.gw.api.answerBotApproval(approve);
    const row = await eventually(task.state, (r) => !!r.answer_turn_id);
    expect(row.status).toBe("answered");
    expect(row.answer_steer_id).toBeNull();
    const started = await eventually(async () => suite.currentWorker.started.get(row.answer_turn_id!), Boolean);
    expect(started?.text).toContain(task.request);
    expect(started?.text).toContain(choice);
    expect(await query("SELECT id FROM turns WHERE thread_id=?", task.threadId)).toHaveLength(2);
    expect(await receipt(task.id, proposal!.id)).toContain('"delivery":"delivered"');
    suite.currentWorker.finish(task.threadId, row.answer_turn_id!, "Done.");
  }, 30_000);
});
