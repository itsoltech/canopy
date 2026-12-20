import { beforeAll, describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { AgentTool, InteractionKind, ui } from "@canopy/contracts";
import { AGENT_BROWSER_HANDOFF_CAPABILITY, BROWSER_ONLY_CAPABILITY } from "@canopy/domain/release/protocol";
import { Schema } from "effect";
import { SqlClient } from "effect/sql";
import { coreAnswer } from "../../apps/gateway/src/core/core-interactions.ts";
import { botsSuite, reply, tool } from "./support/bots.ts";
import { eventually } from "./support/gateway.ts";

const purpose = "Review the hotel total and finish checkout yourself.";
const decode = Schema.decodeSync(Schema.fromJsonString(Schema.JsonObject));

describe("private browser handoffs in delegated bot threads", () => {
  const { suite, add, read, send, settled } = botsSuite({
    database: "sqlite",
    worker: { hello: { capabilities: ["agent_tools_v1", AGENT_BROWSER_HANDOFF_CAPABILITY, BROWSER_ONLY_CAPABILITY] } },
  });

  const deliver = () => suite.current.bots.run((s) => s.deliver(suite.gw.userId));
  const poll = () => suite.current.bots.run((s) => s.poll(suite.gw.userId, new Date()));
  const claim = () => suite.current.bots.run((s) => s.claim(suite.gw.userId));

  const query = <A extends object>(text: string, values: string[]) =>
    suite.gw.runtime.runPromise(SqlClient.SqlClient.use((sql) => sql.unsafe<A>(text, values)));

  beforeAll(async () => {
    suite.currentWorker.holdTurns = true;
    suite.currentWorker.link.send({
      case: "agentToolsReport",
      value: { tools: [{ tool: AgentTool.BROWSER, installed: true, ready: true, version: "0.43.0" }] },
    });

    const ready = await eventually(
      () => suite.gw.api.getOverview({}),
      (o) => o.workers.some((w) => w.id === suite.gw.workerId && w.agentTools.some((t) => t.tool?.ready)),
    );

    expect(ready.workers.find((w) => w.id === suite.gw.workerId)?.agentTools.some((t) => t.tool?.ready)).toBe(true);
    await suite.gw.api.setAgentToolEnabled({ workerId: suite.gw.workerId, tool: AgentTool.BROWSER, enabled: true });
  });

  async function delegate(title: string, background = false, browser = true, existing?: string) {
    const botId = existing ?? (await add(title, { approvalPolicy: "full_access", threadPermission: "full_auto" })).id;
    suite.model = async (input) => {
      if (input.messages.at(-1)?.role === "tool") return reply("Delegated");

      return tool("start_thread", {
        title,
        project_id: suite.projectId,
        workspace_id: suite.workspaceId,
        ...(!background && browser && { worker_id: suite.gw.workerId, required_agent_tool: "browser" }),
        provider: "codex",
        provider_instance: "bots-test",
        model: "gpt-6.1-sol",
        prompt: "Show me the checkout before payment.",
      });
    };

    suite.current.bots.start();

    if (background)
      await suite.current.bots.run((s) =>
        s.enqueue(suite.gw.userId, botId, title, crypto.randomUUID(), {
          hops: 1,
          sender: "system",
          event: true,
        }),
      );
    else await send(botId, title);
    const chat = await settled(botId);
    expect(chat.working).toBe(false);
    expect(chat.messages.at(-1)?.text).toBe("Delegated");
    await suite.current.bots.stop();

    const [target] = await eventually(
      () =>
        query<{ threadId: string; turnId: string }>(
          'SELECT u.thread_id AS "threadId", u.id AS "turnId" FROM turns u JOIN bot_started_threads b ON b.thread_id=u.thread_id JOIN threads th ON th.id=u.thread_id WHERE b.bot_id=$1 AND th.title=$2 AND u.status=\'running\'',
          [botId, title],
        ),
      (rows) => rows.length === 1,
    );

    if (!target) throw new Error("Missing delegated browser turn");

    return { ...target, botId };
  }

  type Target = Awaited<ReturnType<typeof delegate>>;

  async function ask({ threadId, turnId }: Target, question = purpose) {
    const callId = Bun.randomUUIDv7();

    const result = await suite.currentWorker.callTool({
      threadId,
      turnId,
      callId,
      tool: "ask_user",
      args: {
        browser_handoff: true,
        wait: false,
        questions: [
          { id: "browser", kind: "single_choice", header: "Browser", question, options: [{ label: "Return control" }] },
        ],
      },
    });

    expect(result.isError, result.content).toBe(false);

    return callId;
  }

  async function expectCard(target: Target, requestId: string, text = purpose) {
    expect((await poll()).ready).toBe(true);
    await deliver();
    await deliver();
    const chat = await read(target.botId);
    expect(chat.messages.filter((m) => m.browserHandoffId === requestId)).toEqual([
      expect.objectContaining({ kind: "event", browserThreadId: target.threadId, text }),
    ]);
    expect(chat.approvals).toHaveLength(0);
    expect(await claim()).toBeUndefined();
  }

  // The preview service owns worker ACK validation. Exercise its real answer transaction and subsequent delivery.
  const returnBrowser = (requestId: string) =>
    coreAnswer(
      suite.current,
      { userId: suite.gw.userId, browserReturn: true },
      create(ui.AnswerInteractionRequestSchema, { requestId }),
    );

  async function resume(target: Target, id: string) {
    expect((await returnBrowser(id)).status).toBe("answered");

    const [answer] = await eventually(
      () => query<{ id: string }>("SELECT id FROM turns WHERE agent_call_id=$1 AND status='running'", [id]),
      (rows) => rows.length === 1,
    );

    if (!answer) throw new Error("Missing browser answer turn");

    return { ...target, turnId: answer.id };
  }

  async function finish({ threadId, turnId }: Target) {
    suite.currentWorker.finish(threadId, turnId, "Waiting for the owner.");

    const status = await eventually(
      () => query<{ status: string }>("SELECT status FROM turns WHERE id=$1", [turnId]),
      (rows) => rows[0]?.status === "completed",
    );

    expect(status[0]?.status).toBe("completed");
  }

  async function mixInput({ threadId, turnId }: Target) {
    await suite.gw.api.sendMessage({
      threadId,
      text: "A separate instruction from the owner",
      delivery: ui.MessageDelivery.STEER,
    });

    const steers = await eventually(
      () =>
        query<{ status: string }>("SELECT status FROM turn_steers WHERE turn_id=$1 AND author_user_id IS NOT NULL", [
          turnId,
        ]),
      (rows) => rows[0]?.status === "delivered",
    );

    expect(steers[0]?.status).toBe("delivered");
  }

  async function report({ threadId, turnId, botId }: Target, text = "The seller confirmed the booking.") {
    const sent = await suite.currentWorker.callTool({
      threadId,
      turnId,
      tool: "message_delegating_bot",
      args: { text },
    });

    expect(sent.isError, sent.content).toBe(false);
    const callback = await claim();
    expect(callback).toMatchObject({ bot_id: botId, input: expect.stringContaining(text), conversation_id: null });
    await suite.current.bots.run((s) => s.finish(callback!, "completed", text));
  }

  async function requestStop(target: Target, text: string, botId = target.botId) {
    suite.model = async (input) => {
      const last = input.messages.at(-1)!;

      return last.role === "tool"
        ? reply(last.text)
        : tool("cancel_delegation", { thread_id: target.threadId, turn_id: target.turnId });
    };

    suite.current.bots.start();
    await send(botId, text);
  }

  async function stopTask(target: Target, text: string, botId = target.botId) {
    await requestStop(target, text, botId);

    const chat = await eventually(
      () => read(botId),
      (c) => !c.working || c.approvals.length > 0,
      10000,
    );

    await suite.current.bots.stop();
    expect(chat.approvals).toHaveLength(0);
    expect(chat.working).toBe(false);

    return decode(chat.messages.at(-1)!.text);
  }

  const interrupted = ({ threadId, turnId }: Target) =>
    suite.currentWorker.commands.some(
      (c) => c.case === "interruptTurn" && c.value.threadId === threadId && c.value.turnId === turnId,
    );

  test("a private owner can withdraw a cancellation order, stopping work and its handoff before the worker replies", async () => {
    const target = await delegate("Anuluj subskrypcję");
    const { botId, threadId, turnId } = target;
    const id = await ask(target);
    await expectCard(target, id);
    const { bot } = await suite.gw.api.getBot({ botId });

    await suite.gw.api.updateBot({ botId, configuration: { ...bot!.configuration!, approvalPolicy: "safe" } });
    expect(await stopTask(target, "Jednak nie anuluj.")).toMatchObject({
      status: "interrupt_requested",
      handoff_cancelled: true,
    });
    expect(await eventually(async () => interrupted(target), Boolean)).toBe(true);
    expect((await read(botId)).messages.some((m) => m.browserHandoffId === id)).toBe(false);
    await expect(returnBrowser(id)).rejects.toThrow("already cancelled");

    for (const tool of ["message_delegating_bot", "ask_user", "authorize_local_automation"]) {
      const result = await suite.currentWorker.callTool({ threadId, turnId, tool, args: { text: "Late request" } });

      expect(result.isError).toBe(true);
      expect(result.content).toContain("owner stopped");
    }

    const requestId = Bun.randomUUIDv7();
    suite.currentWorker.ask({
      threadId,
      turnId,
      requestId,
      kind: InteractionKind.PERMISSION,
      toolName: "Late action",
      requestJson: "{}",
    });
    const response = await eventually(async () => suite.currentWorker.interactionResponses.get(requestId), Boolean);

    expect(response).toMatchObject({ cancelled: true, allow: false });
    await finish(target);
    await deliver();
    expect(await claim()).toBeUndefined();
    await suite.current.bots.remove(botId);
  }, 20000);

  test("stopping after the asking turn finished cancels the pending card without resuming or interrupting a worker", async () => {
    const target = await delegate("Book a room");
    const id = await ask(target);
    await finish(target);
    await expectCard(target, id);
    expect(await stopTask(target, "Stop this task.")).toMatchObject({ status: "cancelled", handoff_cancelled: true });
    await expect(returnBrowser(id)).rejects.toThrow("already cancelled");
    await suite.current.bus.deliverAnswers();
    expect(await query("SELECT id FROM turns WHERE agent_call_id=$1", [id])).toHaveLength(0);
    expect(interrupted(target)).toBe(false);
    expect((await read(target.botId)).messages.some((m) => m.browserHandoffId === id)).toBe(false);
    await suite.current.bots.remove(target.botId);
  }, 20000);

  test("a stop on the original receipt can interrupt its exact browser answer turn", async () => {
    const target = await delegate("Check quote");
    const id = await ask(target);
    await finish(target);
    await expectCard(target, id);
    const resumed = await resume(target, id);

    expect(await stopTask(target, "Przerwij to zadanie.")).toMatchObject({
      status: "interrupt_requested",
      handoff_cancelled: false,
    });
    expect(await eventually(async () => interrupted(resumed), Boolean)).toBe(true);
    expect(interrupted(target)).toBe(false);
    await finish(resumed);
    await suite.current.bots.remove(target.botId);
  }, 20000);

  test("even full access cannot stop a different bot's task, a mismatched turn or a mixed delegation", async () => {
    const target = await delegate("Collect offers");
    const other = await delegate("Check expenses", false, false);
    const denied = { error: expect.stringContaining("No matching active private delegation") };

    expect(await stopTask(target, "Cancel it", other.botId)).toMatchObject(denied);
    expect(await stopTask({ ...target, turnId: other.turnId }, "Stop")).toMatchObject(denied);
    await mixInput(target);
    expect(await stopTask(target, "Stop")).toMatchObject(denied);
    expect(interrupted(target)).toBe(false);
    expect(interrupted(other)).toBe(false);
    expect(await stopTask(other, "Jednak nie, anuluj.")).toMatchObject({
      status: "interrupt_requested",
      handoff_cancelled: false,
    });
    expect(await eventually(async () => interrupted(other), Boolean)).toBe(true);
    await finish(target);
    await finish(other);
    await suite.current.bots.remove(target.botId);
    await suite.current.bots.remove(other.botId);
  }, 20000);

  test("only a matching stop from the private owner interrupts one of two active delegations", async () => {
    const first = await delegate("Cennik", false, false);
    const second = await delegate("Dostawy", false, false, first.botId);
    const { botId } = first;

    const [watch] = await query<{ call_id: string }>("SELECT call_id FROM bot_thread_watches WHERE target_turn_id=$1", [
      first.turnId,
    ]);

    suite.model = async (input) => {
      const last = input.messages.at(-1)!;

      return last.role === "tool" ? reply(last.text) : tool("read_bot_operation", { operation_id: watch!.call_id });
    };

    suite.current.bots.start();
    await send(botId, "Check the first delegation.");
    const receipt = decode((await settled(botId)).messages.at(-1)!.text);
    await suite.current.bots.stop();
    expect(receipt).toMatchObject({
      operations: [expect.objectContaining({ thread_id: first.threadId, target_turn_id: first.turnId })],
    });
    const denied = { error: expect.stringContaining("direct stop request") };

    for (const text of ["Jednak nie anuluj.", "What about the delivery?", 'Translate "Stop this task."'])
      expect(await stopTask(first, text)).toMatchObject(denied);

    const stop = "Zatrzymaj pracę nad cennikiem „Cennik”. Dostawy niech pracują dalej.";
    expect(await stopTask(second, stop)).toMatchObject(denied);
    expect(interrupted(first)).toBe(false);
    expect(await stopTask(first, stop)).toMatchObject({ status: "interrupt_requested" });
    expect(await eventually(async () => interrupted(first), Boolean)).toBe(true);
    expect(interrupted(second)).toBe(false);
    await finish(first);
    await finish(second);
    await deliver();
    const completion = await claim();

    expect(completion?.input).toContain(second.threadId);
    await suite.current.bots.run((s) => s.finish(completion!, "completed", "Reported"));
    expect(await claim()).toBeUndefined();
    await suite.current.bots.remove(botId);
  }, 20000);

  async function queuedTask(first: Target) {
    const { botId, threadId } = first;
    suite.model = async (input) => {
      const last = input.messages.at(-1)!;

      return last.role === "tool"
        ? reply(last.text)
        : tool("send_message", { thread_id: threadId, text: "Check the group rate.", delivery: "queue" });
    };

    suite.current.bots.start();
    await send(botId, "Check the group rate.");
    const receipt = decode((await settled(botId)).messages.at(-1)!.text);
    await suite.current.bots.stop();
    expect(receipt).toMatchObject({ thread_id: threadId, delivery: "queue" });

    const next = { ...first, turnId: String(receipt["turn_id"]) };
    expect(next.turnId).not.toBe(first.turnId);

    return next;
  }

  test("a queued delegation can be removed without stopping the unrelated running turn", async () => {
    const active = await delegate("Group availability");
    const { botId } = active;
    const queued = await queuedTask(active);
    await requestStop(queued, "Stop");

    const card = await eventually(
      async () => (await read(botId)).approvals.find((a) => a.status === "pending"),
      Boolean,
    );

    expect(card?.prompt).toContain("Group availability");
    await suite.gw.api.answerBotApproval({ approvalId: card!.id, approve: true });
    const chat = await settled(botId);
    await suite.current.bots.stop();
    expect(decode(chat.messages.at(-1)!.text)).toMatchObject({ status: "cancelled" });
    expect(await query("SELECT status FROM turns WHERE id=$1", [queued.turnId])).toEqual([{ status: "cancelled" }]);
    expect(interrupted(active)).toBe(false);
    await finish(active);
    expect(suite.currentWorker.started.has(queued.turnId)).toBe(false);
    await suite.current.bots.remove(botId);
  }, 20000);

  test("Stop from a task card cancels only the named queued delegation and leaves the queue running", async () => {
    const active = await delegate("Check group rates");
    const { threadId, botId } = active;
    const queued = await queuedTask(active);
    const next = await queuedTask(active);
    const stop = () => suite.gw.api.interruptThread({ threadId, expectedTurnId: queued.turnId });
    await stop();
    expect(
      await query("SELECT id,status,withdrawn FROM turns WHERE thread_id=$1 ORDER BY ordinal", [threadId]),
    ).toEqual([
      { id: active.turnId, status: "running", withdrawn: null },
      { id: queued.turnId, status: "cancelled", withdrawn: null },
      { id: next.turnId, status: "queued", withdrawn: null },
    ]);

    await finish(active);
    expect(await eventually(async () => suite.currentWorker.started.has(next.turnId), Boolean)).toBe(true);
    expect(suite.currentWorker.started.has(queued.turnId)).toBe(false);
    await stop();
    expect(
      await query("SELECT id FROM worker_commands WHERE thread_id=$1 AND kind='interruptTurn'", [threadId]),
    ).toHaveLength(0);
    await finish(next);
    await suite.current.bots.remove(botId);
  }, 20000);

  test("a stale receipt cannot follow an unrelated successor, even in a reused private browser thread", async () => {
    const first = await delegate("Availability");
    const { botId } = first;

    await finish(first);
    await deliver();
    const completion = await claim();

    expect(completion?.bot_id).toBe(botId);
    await suite.current.bots.run((s) => s.finish(completion!, "completed", "Reported"));
    const next = await queuedTask(first);
    expect(await eventually(async () => suite.currentWorker.started.has(next.turnId), Boolean)).toBe(true);
    const id = await ask(next);
    await expectCard(next, id);
    expect(await stopTask(first, "Stop")).toMatchObject({
      error: expect.stringContaining("No matching active private delegation"),
    });
    expect(interrupted(next)).toBe(false);
    expect((await read(botId)).messages.some((m) => m.browserHandoffId === id)).toBe(true);
    expect(await stopTask(next, "Stop")).toMatchObject({ status: "interrupt_requested", handoff_cancelled: true });
    expect(await eventually(async () => interrupted(next), Boolean)).toBe(true);
    await finish(next);
    await suite.current.bots.remove(botId);
  }, 20000);

  test("an explicit decision under Always cannot override a revoked project grant", async () => {
    const target = await delegate("Review schedule");
    const { botId } = target;
    const { bot } = await suite.gw.api.getBot({ botId });
    const configuration = { ...bot!.configuration!, approvalPolicy: "always" };
    await suite.gw.api.updateBot({ botId, configuration });

    await requestStop(target, "Stop");

    const card = await eventually(
      async () => (await read(botId)).approvals.find((a) => a.status === "pending"),
      Boolean,
    );

    expect(card?.prompt).toContain("Review schedule");
    await suite.gw.api.updateBot({ botId, configuration, projectScope: { allProjects: false } });
    await suite.gw.api.answerBotApproval({ approvalId: card!.id, approve: true });
    const chat = await settled(botId);
    await suite.current.bots.stop();
    expect(decode(chat.messages.at(-1)!.text)).toMatchObject({
      error: expect.stringMatching(/outside the bot.s access/i),
    });
    expect(interrupted(target)).toBe(false);
    await finish(target);
    await suite.current.bots.remove(botId);
  }, 20000);

  test("a fixed dismissal can be reported, but carries no authority for another handoff or arbitrary input", async () => {
    const target = await delegate("Cancelled checkout");
    const id = await ask(target);
    await expectCard(target, id);
    await suite.gw.api.answerInteraction({ requestId: id, cancelled: true });

    const steer = await eventually(
      () => query<{ status: string }>("SELECT status FROM turn_steers WHERE agent_call_id=$1", [id]),
      (rows) => rows[0]?.status === "delivered",
    );

    expect(steer[0]?.status).toBe("delivered");
    await report(target, "Checkout dismissed.");
    const next = await ask(target, "A new checkout.");
    await deliver();
    expect((await read(target.botId)).messages.some((m) => m.browserHandoffId === next)).toBe(false);
    await query(
      "UPDATE interaction_requests SET response=json_set(response,'$.message','Unexpected input') WHERE id=$1",
      [id],
    );

    const rejected = await suite.currentWorker.callTool({
      threadId: target.threadId,
      turnId: target.turnId,
      tool: "message_delegating_bot",
      args: { text: "A new report" },
    });

    expect(rejected.isError).toBe(true);
    expect(rejected.content).toContain("multiple message origins");
    expect(await claim()).toBeUndefined();
    await finish(target);
    await suite.current.bots.remove(target.botId);
  }, 15000);

  test("only the owner gets the card, and the same running turn can report after return", async () => {
    const target = await delegate("Hotel checkout");
    const id = await ask(target);
    await expectCard(target, id);
    const { botId, threadId } = target;
    const results: string[] = [];
    let exposed = false;
    suite.model = async (input) => {
      exposed ||= input.messages.some((m) => m.text.includes(purpose));
      const last = input.messages.at(-1)!;

      if (last.role === "tool") {
        results.push(last.text);

        return reply("Checked");
      }

      return last.text === "Inspect the thread"
        ? tool("read_thread", { thread_id: threadId })
        : tool("answer_interaction", { thread_id: threadId, request_id: id, cancelled: true });
    };

    suite.current.bots.start();

    for (const prompt of ["Inspect the thread", "Dismiss the request"]) {
      await send(botId, prompt);
      const chat = await settled(botId);
      expect(chat.working).toBe(false);
      expect(chat.approvals).toHaveLength(0);
    }

    await suite.current.bots.stop();
    expect(exposed).toBe(false);
    expect(results).toHaveLength(2);
    expect(decode(results[0]!)).toMatchObject({ interactions: [] });
    expect(decode(results[1]!)).toMatchObject({ error: expect.stringContaining("Only the owner") });
    expect((await returnBrowser(id)).status).toBe("answered");

    const steer = await eventually(
      () => query<{ status: string }>("SELECT status FROM turn_steers WHERE agent_call_id=$1", [id]),
      (rows) => rows[0]?.status === "delivered",
    );

    expect(steer[0]?.status).toBe("delivered");
    await report(target);
    const next = await ask(target, "Review the updated total.");
    await expectCard(target, next, "Review the updated total.");
    await finish(target);
    await deliver();
    expect(await claim()).toBeUndefined();
    await suite.current.bots.remove(botId);
  }, 20000);

  test("a delivered completion watch still routes a pending handoff and a subsequent handoff from its answer turn", async () => {
    const target = await delegate("Reservation");
    const id = await ask(target, "Sign in to the hotel account.");
    await finish(target);

    // Reproduce completion delivery before the question batch, without relying on a race between sweeps.
    const changed = await query(
      "UPDATE bot_thread_watches SET delivered=true WHERE target_turn_id=$1 RETURNING call_id",
      [target.turnId],
    );

    expect(changed).toHaveLength(1);
    await expectCard(target, id, "Sign in to the hotel account.");
    expect((await poll()).ready).toBe(false);
    const resumed = await resume(target, id);
    await report(resumed);
    const next = await ask(resumed);
    await expectCard(resumed, next);
    await mixInput(resumed);

    const mixed = await suite.currentWorker.callTool({
      threadId: resumed.threadId,
      turnId: resumed.turnId,
      tool: "message_delegating_bot",
      args: { text: "A mixed report" },
    });

    expect(mixed.isError).toBe(true);
    expect(mixed.content).toContain("multiple message origins");
    expect(await claim()).toBeUndefined();
    await finish(resumed);
    await suite.current.bots.remove(target.botId);
  }, 20000);

  test("a new answer turn reports against the owner's corrected chat without inheriting owner tools", async () => {
    const target = await delegate("Prepare the old list");
    const id = await ask(target);
    await finish(target);
    await expectCard(target, id);
    const { botId } = target;
    const correction = "Use the revised list when reporting delivery.";
    const delivery = "Delivery 512";
    let sawCorrection = false;
    let privateCatalog: string[] = [];
    let withheld: string[] = [];
    let ownerAccess = false;
    let tools: string[] = [];

    suite.model = async (input) => {
      if (input.messages.at(-1)?.text === correction) {
        privateCatalog = input.tools.map((tool) => tool.name).sort();

        return reply("Updated");
      }

      withheld = (input.withheldTools ?? []).map((tool) => tool.name).sort();

      sawCorrection = input.messages.some((m) => m.source?.sender === "user" && m.text === correction);
      ownerAccess = !!input.ownerAccess;
      tools = input.tools.map((tool) => tool.name);

      return reply(input.messages.at(-1)?.text.includes(delivery) ? "Reported" : "Missing");
    };

    suite.current.bots.start();
    await send(botId, correction);
    expect((await settled(botId)).messages.at(-1)?.text).toBe("Updated");
    const resumed = await resume(target, id);

    const sent = await suite.currentWorker.callTool({
      threadId: resumed.threadId,
      turnId: resumed.turnId,
      tool: "message_delegating_bot",
      args: { text: delivery },
    });

    expect(sent.isError).toBe(false);
    expect((await settled(botId)).messages.at(-1)?.text).toBe("Reported");
    await finish(resumed);
    suite.model = async (input) => {
      const report = input.messages.some((m) => m.source?.sender === target.threadId && m.text.includes(delivery));
      const answer = input.messages.some((m) => m.role === "assistant" && m.text === "Reported");

      return reply(report && answer && input.ownerAccess ? "Both present" : "Missing");
    };

    await send(botId, "Recall the delivery");
    expect((await settled(botId)).messages.at(-1)?.text).toBe("Both present");
    await suite.current.bots.stop();
    await suite.current.bots.remove(botId);
    expect(sawCorrection).toBe(true);
    expect(ownerAccess).toBe(false);
    expect(tools).toEqual([]);
    expect(privateCatalog).toContain("memory_search");
    expect(withheld).toEqual(privateCatalog);
  }, 20000);

  test.each(["revoked project", "missing card"])(
    "%s isolates an already queued browser result without restoring tool access",
    async (reason) => {
      const target = await delegate("Private checkout");
      const { botId } = target;
      const id = await ask(target);
      await finish(target);
      await expectCard(target, id);
      const resumed = await resume(target, id);

      const sent = await suite.currentWorker.callTool({
        threadId: target.threadId,
        turnId: resumed.turnId,
        tool: "message_delegating_bot",
        args: { text: "Delivery ready" },
      });

      expect(sent.isError).toBe(false);

      if (reason === "revoked project") {
        const { bot } = await suite.gw.api.getBot({ botId });
        await suite.gw.api.updateBot({
          botId,
          configuration: bot!.configuration,
          projectScope: { allProjects: false },
        });
      } else {
        const deleted = await query("DELETE FROM bot_messages WHERE bot_id=$1 AND message_key=$2 RETURNING id", [
          botId,
          `activity:browser-handoff:${target.threadId}:${id}`,
        ]);

        expect(deleted).toHaveLength(1);
      }

      const turn = await claim();
      expect(turn?.bot_id).toBe(botId);
      const access = await suite.current.bots.run((s) => s.memoryAccess(suite.gw.userId, turn!));
      expect(access).toMatchObject({ browserReport: false, ownerAccess: false, messagingTurn: false });

      await expect(
        suite.current.bots.run((s) =>
          s.planCall(turn!, "write", { name: "send_message", source: "platform", parameters: {}, description: "" }, {}),
        ),
      ).rejects.toThrow("Browser reports cannot run tools");
      await suite.current.bots.run((s) => s.finish(turn!, "completed", "Done"));
      await finish(resumed);
      await suite.current.bots.remove(botId);
    },
    15000,
  );

  test("ordinary async questions still wake the bot, while a handoff waits only for the owner", async () => {
    const target = await delegate("Room selection");
    const ordinary = await delegate("Room questions", false, false);
    const watcher = await add("Project monitor", { approvalPolicy: "full_access" });
    suite.model = async (input) =>
      input.messages.at(-1)?.role === "tool"
        ? reply("Watching")
        : tool("create_trigger", {
            title: "Questions",
            instructions: "Tell me about open questions.",
            event: "thread.needs_input",
            filter: { scope: { project: [suite.projectId] } },
          });
    suite.current.bots.start();
    await send(watcher.id, "Monitor questions");
    expect((await settled(watcher.id)).triggers).toHaveLength(1);
    await suite.current.bots.stop();
    const routines = () => suite.current.bots.run((s) => s.deliverRoutines(suite.gw.userId, new Date()));
    const id = await ask(target);
    await routines();
    expect(await claim()).toBeUndefined();
    const other = Bun.randomUUIDv7();

    const question = await suite.currentWorker.callTool({
      threadId: ordinary.threadId,
      turnId: ordinary.turnId,
      callId: other,
      tool: "ask_user",
      args: {
        wait: false,
        questions: [{ id: "room", header: "Room", kind: "text", question: "Which room?" }],
      },
    });

    expect(question.isError, question.content).toBe(false);
    await deliver();
    const notice = await claim();
    expect(notice?.client_request_id).toEndWith(":" + other);
    expect(notice?.input).not.toContain(id);
    await suite.current.bots.run((s) => s.finish(notice!, "completed", "Room requested"));
    await routines();
    const event = await claim();
    expect(event?.bot_id).toBe(watcher.id);
    expect(event?.input).toContain(other);
    expect(event?.input).not.toContain(id);
    await suite.current.bots.run((s) => s.finish(event!, "completed", "Notified"));
    expect(await claim()).toBeUndefined();
    expect((await read(target.botId)).messages.filter((m) => m.browserHandoffId === id)).toHaveLength(1);
    await finish(target);
    await finish(ordinary);
    await suite.current.bots.remove(ordinary.botId);
    await suite.current.bots.remove(watcher.id);
    await suite.current.bots.remove(target.botId);
  }, 15000);

  test.each(["revoked project", "mixed input", "unverified delegation", "general purpose thread"])(
    "%s blocks delivery to the bot and its chat",
    async (reason) => {
      const target = await delegate(reason, reason === "unverified delegation", reason !== "general purpose thread");
      const { botId } = target;
      const id = await ask(target);

      if (reason === "revoked project") {
        const { bot } = await suite.gw.api.getBot({ botId });
        await suite.gw.api.updateBot({
          botId,
          configuration: bot!.configuration,
          projectScope: { allProjects: false },
        });
      } else if (reason === "mixed input") {
        await mixInput(target);
      }

      await deliver();
      expect((await read(botId)).messages.some((m) => m.browserHandoffId === id || m.text.includes(purpose))).toBe(
        false,
      );
      expect(await claim()).toBeUndefined();
      expect((await poll()).ready).toBe(false);
      await finish(target);

      if (reason === "mixed input") {
        // A receipt for a suppressed card must not establish a private route on the next turn.
        const resumed = await resume(target, id);

        const rejected = await suite.currentWorker.callTool({
          threadId: target.threadId,
          turnId: resumed.turnId,
          tool: "message_delegating_bot",
          args: { text: "No owner card" },
        });

        expect(rejected.isError).toBe(true);
        expect(rejected.content).toContain("multiple message origins");
        expect(await claim()).toBeUndefined();
        await finish(resumed);
      }

      await suite.current.bots.remove(botId);
    },
    15000,
  );
});
