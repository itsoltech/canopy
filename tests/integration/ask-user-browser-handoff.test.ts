import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { Provider, ui } from "@canopy/contracts";
import { GatewayStore } from "@canopy/gateway/store";
import { Schema } from "effect";
import { coreAnswer } from "../../apps/gateway/src/core/core-interactions.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const purpose = "Sign in to the booking site and close the form.";

const question = {
  id: "browser",
  header: "Browser",
  kind: "single_choice",
  question: purpose,
  options: [{ label: "Return control" }],
};

const args = { browser_handoff: true, wait: false, questions: [question] };
const answerJson = JSON.stringify({ answers: [{ id: "browser", kind: "choice", labels: ["Return control"] }] });
const readChild = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ thread_id: Schema.String })));

const turns = (gw: ScriptedTestGateway, id: string) => gw.runtime.runPromise(GatewayStore.use((s) => s.turnsOf(id)));

async function running(gw: ScriptedTestGateway, threadId: string) {
  const rows = await eventually(
    () => turns(gw, threadId),
    (rows) => rows[0]?.status === "running",
  );

  expect(rows[0]?.status).toBe("running");

  return { threadId, turnId: rows[0]!.id };
}

async function setup(gw: ScriptedTestGateway) {
  const { api, workerId, worker } = gw;
  worker.holdTurns = true;
  const projectId = (await api.createProject({ name: "Browser" })).project!.id;
  const workspaceId = (await api.createWorkspace({ projectId, workerId, rootPath: "/repo" })).workspace!.id;

  const { thread } = await api.createThread({
    projectId,
    workspaceId,
    provider: Provider.CODEX,
    initialMessage: "Check my booking",
  });

  const parent = await running(gw, thread!.id);

  const child = await worker.callTool({
    ...parent,
    tool: "spawn_thread",
    args: { title: "Booking", prompt: "Check the reservation", notify: false },
  });

  expect(child.isError).toBe(false);

  return { parent, source: await running(gw, readChild(child.content).thread_id) };
}

test("a side thread has one browser card and resumes once only after the owner's browser return", async () => {
  const gw = await startScriptedSqliteTestGateway();

  try {
    const { parent, source } = await setup(gw);
    const ask = { ...source, tool: "ask_user", args };

    for (const invalid of [
      { ...args, wait: true },
      { ...args, questions: [question, { ...question, id: "another" }] },
      { ...args, questions: [{ ...question, options: [{ label: "Approve payment" }] }] },
      { ...args, questions: [{ ...question, recommended: "Return control" }] },
    ]) {
      const refused = await gw.worker.callTool({ ...ask, args: invalid });
      expect(refused.isError).toBe(true);
      expect(refused.content).toContain("browser_handoff requires");
    }

    const attempts = await Promise.all([gw.worker.callTool(ask), gw.worker.callTool(ask)]);
    expect(attempts.filter((a) => !a.isError)).toHaveLength(1);
    expect(attempts.find((a) => a.isError)?.content).toContain("already pending");

    const cards = await gw.runtime.runPromise(GatewayStore.use((s) => s.pendingInteractions(source.threadId)));
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ routedTo: "human", asynchronous: true });
    expect(JSON.parse(cards[0]!.requestJson)).toEqual(args);
    const requestId = cards[0]!.requestId;

    const replay = await gw.worker.callTool({ ...ask, callId: requestId });
    expect(JSON.parse(replay.content)).toMatchObject({ question_set_id: requestId, status: "pending" });

    const forged = await gw.worker.callTool({
      ...parent,
      tool: "answer_interaction",
      args: { request_id: requestId, response: "answer", answer_json: answerJson },
    });

    expect(forged.isError).toBe(true);
    expect(forged.content).toContain("answered by the user");
    expect(await failure(gw.api.answerInteraction({ requestId, answerJson }))).toContain("Browser Preview");
    const answer = create(ui.AnswerInteractionRequestSchema, { requestId });

    await expect(coreAnswer(gw.core, { userId: gw.userId, bot: { id: Bun.randomUUIDv7() } }, answer)).rejects.toThrow(
      "Browser Preview",
    );
    await expect(coreAnswer(gw.core, { userId: gw.userId, turnPermission: true }, answer)).rejects.toThrow(
      "Browser Preview",
    );
    await expect(coreAnswer(gw.core, { userId: Bun.randomUUIDv7(), browserReturn: true }, answer)).rejects.toThrow(
      "interaction not found",
    );

    gw.worker.finish(source.threadId, source.turnId);

    const finished = await eventually(
      () => turns(gw, source.threadId),
      (rows) => rows[0]?.status === "completed",
    );

    expect(finished[0]?.status).toBe("completed");
    expect(finished).toHaveLength(1);

    const by = { userId: gw.userId, browserReturn: true };
    const accepted = await coreAnswer(gw.core, by, answer);
    expect(accepted.status).toBe("answered");
    await expect(coreAnswer(gw.core, by, answer)).rejects.toThrow("already answered");
    await gw.core.bus.deliverAnswers();

    const next = await eventually(
      () => turns(gw, source.threadId),
      (rows) => rows[1]?.status === "running",
    );

    expect(next).toHaveLength(2);
    expect(next[1]).toMatchObject({ status: "running", trigger: "agent_bus" });
    const text = next[1]!.input.text;
    expect(text).toContain('"browser_returned":true');
    expect(text).toContain(purpose);
    expect(text).toContain(source.turnId);
    expect(text).toContain(requestId);
    expect(text).toContain("does not confirm a payment");
    expect(text).toContain("message_delegating_bot");
  } finally {
    await gw.close();
  }
}, 15000);

test("only the human can dismiss a browser card and cancellation never signals a return", async () => {
  const gw = await startScriptedSqliteTestGateway();

  try {
    const { source, parent } = await setup(gw);
    const requestId = Bun.randomUUIDv7();
    const asked = await gw.worker.callTool({ ...source, callId: requestId, tool: "ask_user", args });
    expect(asked.isError).toBe(false);
    const cancel = create(ui.AnswerInteractionRequestSchema, { requestId, cancelled: true });

    await expect(gw.core.answerInteraction(cancel)).rejects.toThrow("Browser Preview");
    await expect(coreAnswer(gw.core, { threadId: source.threadId }, cancel)).rejects.toThrow("Browser Preview");
    expect((await gw.api.answerInteraction(cancel)).interaction?.status).toBe("cancelled");

    const result = await gw.worker.callTool({ ...source, tool: "get_answers", args: { question_set_id: requestId } });
    expect(JSON.parse(result.content)).toMatchObject({ status: "dismissed", browser_returned: false, answers: [] });

    const dismissal = await eventually(
      async () => [...gw.worker.steered.values()].find((text) => text.includes(requestId)),
      Boolean,
    );

    expect(dismissal).toContain('"browser_returned":false');

    const ordinary = Bun.randomUUIDv7();

    const generic = await gw.worker.callTool({
      ...parent,
      tool: "ask_user",
      callId: ordinary,
      args: { questions: [question], wait: false },
    });

    expect(generic.isError).toBe(false);
    await expect(
      coreAnswer(
        gw.core,
        { userId: gw.userId, browserReturn: true },
        create(ui.AnswerInteractionRequestSchema, { requestId: ordinary, answerJson }),
      ),
    ).rejects.toThrow("not a browser handoff");
    expect((await gw.api.answerInteraction({ requestId: ordinary, answerJson })).interaction?.status).toBe("answered");

    const another = await gw.worker.callTool({ ...source, tool: "ask_user", args });
    expect(another.isError).toBe(false);
  } finally {
    await gw.close();
  }
}, 15000);
