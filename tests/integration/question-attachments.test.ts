import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { InteractionKind, MentionKind, MentionSchema, Provider } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { qualifyId } from "@canopy/domain/computers";
import { GatewayStore } from "@canopy/gateway/store";
import { QUESTION_ATTACHMENTS_CAPABILITY, STEER_ATTACHMENTS_CAPABILITY } from "@canopy/domain/release/protocol";
import { answerQuestions } from "../../apps/mobile/src/api/questions.ts";
import { eventually, failure, SCRIPTED_ATTACHMENTS_ROOT, type ScriptedTestGateway } from "./support/gateway.ts";
import { configComputer, pairConfig } from "./support/config-sync.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const questions = [
  { id: "code", header: "Code", kind: "text", question: "Can you share the source file?" },
  { id: "extra", header: "Extra", kind: "text", question: "Anything else?" },
];

const data = new TextEncoder().encode("line one\nline two");

async function start(gw: ScriptedTestGateway) {
  gw.worker.holdTurns = true;
  const projectId = (await gw.api.createProject({ name: "Questions" })).project!.id;

  const workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo" })).workspace!
    .id;

  const { thread } = await gw.api.createThread({
    projectId,
    workspaceId,
    provider: Provider.CODEX,
    initialMessage: "Check the code",
  });

  const threadId = thread!.id;

  const [turn] = await eventually(
    () => gw.runtime.runPromise(GatewayStore.use((s) => s.turnsOf(threadId))),
    (rows) => rows[0]?.status === "running",
  );

  expect(turn?.status).toBe("running");

  return { threadId, turnId: turn!.id };
}

const gateway = () =>
  startScriptedSqliteTestGateway({
    worker: { hello: { capabilities: [QUESTION_ATTACHMENTS_CAPABILITY, STEER_ATTACHMENTS_CAPABILITY] } },
  });

async function pending(gw: ScriptedTestGateway, threadId: string, id: string) {
  const [request] = await eventually(
    () => gw.runtime.runPromise(GatewayStore.use((s) => s.pendingInteractions(threadId))),
    (requests) => requests[0]?.requestId === id,
  );

  expect(request?.requestId).toBe(id);

  return request!;
}

test("a composed answer steers the cited passage and only the submitted step's files into the asking thread", async () => {
  const gw = await gateway();

  try {
    const source = await start(gw);
    const id = Bun.randomUUIDv7();
    await gw.worker.callTool({ ...source, callId: id, tool: "ask_user", args: { questions, wait: false } });
    const request = await pending(gw, source.threadId, id);
    const file = (await gw.api.uploadAttachment({ name: "code.txt", data })).attachment!;
    const skipped = (await gw.api.uploadAttachment({ name: "extra.txt", data: new Uint8Array([65]) })).attachment!;
    const text = "[quote] [code.txt]";

    await answerQuestions(
      gw.api,
      request,
      [
        { id: "code", kind: "text", text },
        { id: "extra", kind: "skipped" },
      ],
      false,
      {
        code: {
          text,
          quotes: [{ text: "the source file", start: 0, end: 7 }],
          mentions: [
            create(MentionSchema, {
              kind: MentionKind.ATTACHMENT,
              start: 8,
              end: text.length,
              name: file.id,
              label: file.name,
            }),
          ],
          attachments: [file],
        },
        extra: { text: "", mentions: [], quotes: [], attachments: [skipped] },
      },
    );

    const input = await eventually(async () => gw.worker.started.get([...gw.worker.steered.keys()][0] ?? ""), Boolean);
    expect(input?.attachments.map((a) => a.attachmentId)).toEqual([file.id]);
    expect(input?.text).toContain("> the source file");
    const badge = input!.mentions[0]!;
    expect(badge.name).toBe(file.id);
    expect(input!.text.slice(badge.start, badge.end)).toBe("[Attachment 1: code.txt]");
    expect(input?.text).not.toContain("extra.txt");
    expect(input?.text).toContain(`${SCRIPTED_ATTACHMENTS_ROOT}/${source.threadId}/${file.id}/code.txt`);
    expect((await gw.worker.fetchBlob(source.threadId, input!.attachments[0]!.sha256)).data).toEqual(data);
    expect(gw.worker.inputs.get(source.threadId)).toHaveLength(1);
  } finally {
    await gw.close();
  }
}, 20_000);

test("blocking and native answers deliver files before continuing without accepting already bound uploads", async () => {
  const gw = await gateway();

  try {
    const source = await start(gw);
    const { threadId } = source;
    const callId = Bun.randomUUIDv7();
    const waiting = gw.worker.callTool({ ...source, callId, tool: "ask_user", args: { questions, wait: true } });
    const request = await pending(gw, threadId, callId);
    const file = (await gw.api.uploadAttachment({ name: "code.txt", data })).attachment!;

    const answers = [
      { id: "code", kind: "text", text: "[code.txt]" },
      { id: "extra", kind: "skipped" },
    ] as const;

    const content = { code: { text: "", mentions: [], quotes: [], attachments: [file] } };
    await answerQuestions(gw.api, request, answers, false, content);
    const result = await waiting;
    expect(result.attachments.map((a) => a.attachmentId)).toEqual([file.id]);
    expect(result.content).toContain(`${SCRIPTED_ATTACHMENTS_ROOT}/${threadId}/${file.id}/code.txt`);
    expect(result.content).toContain("[Attachment 1: code.txt]");
    const replay = await gw.worker.callTool({ ...source, tool: "get_answers", args: { question_set_id: callId } });
    expect(replay.attachments).toEqual(result.attachments);

    const requestId = Bun.randomUUIDv7();

    const ask = {
      ...source,
      requestId,
      kind: InteractionKind.QUESTION,
      toolName: "request_user_input",
      requestJson: JSON.stringify({ questions }),
    };

    gw.worker.ask(ask);
    const native = await pending(gw, threadId, requestId);
    expect(await failure(answerQuestions(gw.api, native, answers, false, content))).toContain("already sent");
    const fresh = (await gw.api.uploadAttachment({ name: "new.txt", data })).attachment!;
    await answerQuestions(gw.api, native, answers, false, { code: { ...content.code, attachments: [fresh] } });
    const response = await eventually(async () => gw.worker.interactionResponses.get(requestId), Boolean);
    expect(response?.attachments.map((a) => a.attachmentId)).toEqual([fresh.id]);
    expect(response?.answerJson).toContain(`${SCRIPTED_ATTACHMENTS_ROOT}/${threadId}/${fresh.id}/new.txt`);
    gw.worker.interactionResponses.delete(requestId);
    gw.worker.ask(ask);
    expect(await eventually(async () => gw.worker.interactionResponses.get(requestId), Boolean)).toEqual(response);
    expect(gw.worker.inputs.get(threadId)).toHaveLength(1);
  } finally {
    await gw.close();
  }
}, 20_000);

test("a quoted marker cannot redirect files into a different or private native answer", async () => {
  const gw = await gateway();

  try {
    const source = await start(gw);
    const requestId = Bun.randomUUIDv7();
    const marker = "[Attachment 1: copy.txt]";
    const file = (await gw.api.uploadAttachment({ name: "copy.txt", data })).attachment!;

    gw.worker.ask({
      ...source,
      requestId,
      kind: InteractionKind.QUESTION,
      toolName: "AskUserQuestion",
      requestJson: JSON.stringify({
        input: {
          questions: [
            { question: "Private?", isSecret: true },
            { question: "Which label?", options: [{ label: marker }, { label: "None" }] },
            { question: "Provide a copy?" },
          ],
        },
      }),
    });
    const native = await pending(gw, source.threadId, requestId);

    const rejected = await failure(
      gw.api.answerInteraction({
        requestId,
        answerJson: JSON.stringify({ "Private?": marker }),
        attachments: [{ attachmentId: file.id, questionIndex: 0, start: 0 }],
      }),
    );

    expect(rejected).toContain("does not match your answer");
    await answerQuestions(
      gw.api,
      native,
      [
        { id: "q0", kind: "skipped" },
        { id: "q1", kind: "choice", labels: [marker] },
        { id: "q2", kind: "text", text: "" },
      ],
      false,
      { q2: { text: "", mentions: [], quotes: [], attachments: [file] } },
    );
    const response = await eventually(async () => gw.worker.interactionResponses.get(requestId), Boolean);
    expect(JSON.parse(response!.answerJson)).toEqual({
      "Private?": "",
      "Which label?": marker,
      "Provide a copy?": expect.stringContaining(`/${file.id}/copy.txt`),
    });
  } finally {
    await gw.close();
  }
}, 20_000);

test.skipIf(!dockerAvailable)(
  "a linked answer uploads its file to the question's home before the new turn starts",
  async () => {
    const home = await configComputer("Question home");
    const viewer = await configComputer("Answering computer");

    try {
      await pairConfig(home, viewer);
      expect(await eventually(async () => viewer.links.reachable().includes(home.node), Boolean, 15_000)).toBe(true);
      const gw = home.gateway;
      const source = await start(gw);
      const callId = Bun.randomUUIDv7();
      await gw.worker.callTool({ ...source, callId, tool: "ask_user", args: { questions, wait: false } });
      const request = await pending(gw, source.threadId, callId);
      const { api } = viewer.gateway;
      const file = (await api.uploadAttachment({ name: "transfer.txt", data })).attachment!;
      gw.worker.steerMode = "not_running";
      await answerQuestions(
        api,
        { ...request, requestId: qualifyId(callId, home.node) },
        [
          { id: "code", kind: "text", text: "" },
          { id: "extra", kind: "skipped" },
        ],
        false,
        { code: { text: "", mentions: [], quotes: [], attachments: [file] } },
      );
      const turns = () => gw.runtime.runPromise(GatewayStore.use((s) => s.turnsOf(source.threadId)));
      const queued = (await eventually(turns, (rows) => rows.length === 2))[1];
      expect(queued?.status).toBe("queued");
      gw.worker.finish(source.threadId, source.turnId);
      const input = await eventually(async () => gw.worker.started.get(queued!.id), Boolean);
      const transferred = input!.attachments[0]!;
      expect(transferred.attachmentId).not.toBe(file.id);
      expect(input?.mentions[0]?.name).toBe(transferred.attachmentId);
      expect((await gw.worker.fetchBlob(source.threadId, transferred.sha256)).data).toEqual(data);
    } finally {
      await viewer.close();
      await home.close();
    }
  },
  30_000,
);
