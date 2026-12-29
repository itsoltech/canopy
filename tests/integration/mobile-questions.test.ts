import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { InteractionKind, ItemStatus, Provider, ui, type AgentMessageSchema } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { parseObject, str } from "@canopy/domain/json";
import { answerText, currentAnswer } from "@canopy/domain/questions";
import { SqlClient } from "effect/sql";
import { answerQuestions, mobileQuestions } from "../../apps/mobile/src/api/questions.ts";
import { summarize, turnBody } from "../../apps/mobile/src/features/timeline/turn-plan.ts";
import {
  childRequestUpdates,
  hasChildRequests,
} from "../../apps/mobile/src/features/threads/questions/child-requests.ts";
import { routedMobileClient } from "../../apps/mobile/src/api/routes.ts";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { NetworkAccess } from "../../apps/gateway/src/network/network.ts";
import { mountMobileNetwork } from "../../apps/gateway/src/network/devices.ts";
import { nodePinnedTransport } from "./support/phone.ts";
import { eventually, startTestGateway, watchUntil, type TestGateway } from "./support/gateway.ts";
import { followThread } from "./support/thread-watch.ts";

const questions = [
  {
    id: "direction",
    header: "Direction",
    question: "Which direction?",
    kind: "single_choice",
    options: [{ label: "North", description: "Keep the current route" }, { label: "South" }],
    recommended: "North",
  },
  {
    id: "extras",
    header: "Extras",
    question: "Which extras?",
    kind: "multiple_choice",
    options: [{ label: "Map" }, { label: "Compass" }],
  },
  { id: "notes", header: "Notes", question: "Any notes?", kind: "text" },
  { id: "optional", header: "Optional", question: "Anything else?", kind: "text" },
];

function mobileWork(state: ui.ThreadSnapshot, turnId: string) {
  const turn = state.turns.find((t) => t.id === turnId)!;

  const rows = turnBody(
    turn,
    state.items.filter((entry) => entry.turnId === turnId),
    [],
  );

  return summarize(
    rows,
    { startMs: undefined, endMs: undefined, live: turn.status === "running" },
    new Map(),
    () => undefined,
  );
}

describe.skipIf(!dockerAvailable)("mobile answers over paired Network access", () => {
  let gw: TestGateway;
  let network: NetworkAccess;
  let unmount: () => void;
  let token = "";
  let projectId = "";
  let workspaceId = "";
  const transport = nodePinnedTransport();

  const client = (deviceToken = token) =>
    routedMobileClient({
      connection: gw.core.mobile.networkRoutes(),
      token: deviceToken,
      transport,
    }).api;

  const query = <A extends object>(statement: string, ...params: string[]) =>
    gw.runtime.runPromise(SqlClient.SqlClient.use((sql) => sql.unsafe<A>(statement, params)));

  async function mount() {
    network = new NetworkAccess({ store: new ComputerStore(gw.runtime, gw.userId, gw.secretsKey), host: "127.0.0.1" });
    gw.core.network = network;
    unmount = mountMobileNetwork(gw.core, network);
    await network.start();
    await network.update(create(ui.UpdateNetworkAccessRequestSchema, { action: "set_enabled", enabled: true }));
  }

  async function pair() {
    const invitation = await gw.api.createMobilePairing({});
    const phone = routedMobileClient({ connection: gw.core.mobile.networkRoutes(), transport });

    return phone.pairing.exchangeMobilePairing({ code: invitation.code, name: "Question phone", platform: "android" });
  }

  async function snapshot(threadId: string) {
    const updates = await watchUntil(client(), threadId, (u) => u.some((v) => v.change.case === "snapshot"));
    const snapshot = updates.find((u) => u.change.case === "snapshot");

    if (snapshot?.change.case !== "snapshot") throw new Error("Missing phone snapshot");

    return snapshot.change.value;
  }

  async function start(title = "Mobile questions") {
    gw.worker.holdTurns = true;

    const thread = (
      await gw.api.createThread({
        projectId,
        workspaceId,
        provider: Provider.CODEX,
        title,
        initialMessage: "Ask questions",
      })
    ).thread!;

    const state = await eventually(
      () => snapshot(thread.id),
      (s) => s.turns.some((t) => t.status === "running"),
    );

    return { threadId: thread.id, turnId: state.turns.find((t) => t.status === "running")!.id };
  }

  async function ask(tool: string, source: { threadId: string; turnId: string }, wait = false) {
    const requestId = Bun.randomUUIDv7();

    if (tool === "ask_user")
      await gw.worker.callTool({ ...source, callId: requestId, tool, args: { questions, wait } });
    else
      gw.worker.ask({
        ...source,
        requestId,
        kind: InteractionKind.QUESTION,
        toolName: tool,
        requestJson: JSON.stringify(
          tool === "AskUserQuestion"
            ? {
                input: {
                  questions: questions.map((q) => ({
                    header: q.header,
                    question: q.question,
                    options: q.options ?? [{ label: "Default" }, { label: "Custom" }],
                    multiSelect: q.kind === "multiple_choice",
                  })),
                },
              }
            : { questions },
        ),
      });

    const state = await eventually(
      () => snapshot(source.threadId),
      (s) => s.interactions.some((q) => q.requestId === requestId),
    );

    const interaction = state.interactions.find((q) => q.requestId === requestId)!;
    expect(mobileQuestions(interaction)).toHaveLength(4);

    return interaction;
  }

  async function answered(interaction: ui.Interaction, expected: string[]) {
    const state = await eventually(
      () => snapshot(interaction.threadId),
      (s) =>
        s.items.some(
          (entry) =>
            entry.item?.content.case === "interactionPrompt" &&
            entry.item.content.value.requestId === interaction.requestId &&
            Boolean(entry.item.content.value.outcome),
        ),
    );

    const item = state.items.find(
      (entry) =>
        entry.item?.content.case === "interactionPrompt" &&
        entry.item.content.value.requestId === interaction.requestId,
    )?.item;

    expect(item?.content.case).toBe("interactionPrompt");

    if (item?.content.case !== "interactionPrompt") throw new Error("Missing question timeline record");
    const prompt = item.content.value;
    expect(prompt.outcome).toBe("answered");
    expect(prompt.answeredByUserId).toBe(gw.userId);
    expect(mobileQuestions(interaction).map((q) => answerText(prompt.responseJson, q))).toEqual(expected);
    expect(state.interactions.some((q) => q.requestId === interaction.requestId)).toBe(false);
  }

  beforeAll(async () => {
    gw = await startTestGateway();
    await mount();
    token = (await pair()).deviceToken;
    projectId = (await gw.api.createProject({ name: "Mobile questions" })).project!.id;
    workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo" })).workspace!.id;
  }, 60_000);
  afterAll(async () => {
    unmount?.();
    await network?.close();
    await gw?.close();
  });

  for (const tool of ["AskUserQuestion", "request_user_input", "ask_user"]) {
    test(`${tool}: choices, multi-select, custom text and explicit skip reach the worker and timeline`, async () => {
      const source = await start();
      const interaction = await ask(tool, source);
      const q = mobileQuestions(interaction);

      if (tool === "request_user_input")
        expect(mobileWork(await snapshot(source.threadId), source.turnId).hint).toBe("Waiting for your answer…");

      if (tool === "ask_user")
        await expect(
          answerQuestions(
            client(),
            interaction,
            q.map((question) => ({ id: question.id, kind: "choice", labels: ["Invalid option"] })),
          ),
        ).rejects.toMatchObject({ code: Code.InvalidArgument });
      await answerQuestions(client(), interaction, [
        { id: q[0]!.id, kind: "choice", labels: ["North"] },
        { id: q[1]!.id, kind: "choice", labels: ["Map", "Compass"] },
        { id: q[2]!.id, kind: "text", text: "Take the scenic route" },
        { id: q[3]!.id, kind: "skipped" },
      ]);
      await answered(interaction, ["North", "Map, Compass", "Take the scenic route", "Skipped"]);

      if (tool !== "ask_user") {
        const response = await eventually(
          async () => gw.worker.interactionResponses.get(interaction.requestId),
          Boolean,
        );

        expect(response?.cancelled).toBe(false);
        expect(parseObject(response!.answerJson)).toEqual(
          tool === "AskUserQuestion"
            ? {
                "Which direction?": "North",
                "Which extras?": "Map, Compass",
                "Any notes?": "Take the scenic route",
                "Anything else?": "",
              }
            : {
                direction: { answers: ["North"] },
                extras: { answers: ["Map", "Compass"] },
                notes: { answers: ["Take the scenic route"] },
                optional: { answers: [] },
              },
        );
      } else
        expect(
          str(
            parseObject(
              (
                await gw.worker.callTool({
                  ...source,
                  tool: "get_answers",
                  args: { question_set_id: interaction.requestId },
                })
              ).content,
            )["status"],
          ),
        ).toBe("answered");
      gw.worker.finish(source.threadId, source.turnId);
    }, 20_000);
  }

  test("a phone answers questions from Codex messages while the turn runs and after reconnecting to a finished turn", async () => {
    const { threadId, turnId } = await start();
    const phone = client();

    function open(base?: ui.ThreadSnapshot) {
      const abort = new AbortController();

      const updates = phone.watchThread(
        { threadId, sequence: true, incremental: true, pageSize: 24, syncCursor: base?.syncCursor },
        { signal: abort.signal },
      );

      return followThread(updates, abort, base);
    }

    function complete(itemId: string, message: MessageInitShape<typeof AgentMessageSchema>) {
      gw.worker.emit(threadId, turnId, {
        case: "itemCompleted",
        value: {
          item: {
            itemId,
            status: ItemStatus.COMPLETED,
            content: { case: "agentMessage", value: { phase: "commentary", ...message } },
          },
        },
      });
    }

    // Codex suggestions carry the full answer in the label, including text over ask_user's 120-character limit.
    const jsonOption =
      "JSON with one object per record, retaining the original field names and grouping related measurements so the mobile app can read them offline.";

    const choice = { title: "Which export format?", options: ["CSV", jsonOption] };
    const plain = "Should the export have a footer?\n\n- Yes\n- No";
    const asking = { text: "I can prepare the templates while you choose.", asyncQuestions: [choice] };
    let view = await open();

    try {
      complete("export-question", asking);
      complete("export-question", asking);
      complete("ordinary-message", { text: plain });
      await view.until(
        (s) => s.interactions.length > 0 && s.items.some((entry) => entry.item?.itemId === "ordinary-message"),
      );
      expect(view.state.items.find((entry) => entry.item?.itemId === "ordinary-message")?.item?.content).toMatchObject({
        case: "agentMessage",
        value: { text: plain },
      });
      expect(view.state.interactions).toHaveLength(1);
      const request = view.state.interactions[0]!;
      expect(request).toMatchObject({ threadId, turnId, toolName: "ask_user", asynchronous: true, status: "pending" });
      expect(mobileWork(view.state, turnId)).toMatchObject({ hint: "Thinking…", running: 0 });
      expect(request.expiresAt).toBeUndefined();
      const form = mobileQuestions(request);
      expect(form).toMatchObject([
        { question: choice.title, kind: "single_choice", options: [{ label: "CSV" }, { label: jsonOption }] },
      ]);
      await answerQuestions(phone, request, [currentAnswer(form[0]!, [jsonOption], "")!]);
      await view.until((s) => !s.interactions.length && s.steers.some((steer) => steer.status === "delivered"));
      expect(view.state.turns).toMatchObject([{ id: turnId, status: "running" }]);
      expect(view.state.steers).toMatchObject([
        { turnId, status: "delivered", sourceKind: "answer", sourceThreadId: "" },
      ]);
      expect(view.state.steers[0]?.sender).toBeUndefined();
      expect(gw.worker.steered.get(view.state.steers[0]!.id)).toContain(`${choice.title}\n${jsonOption}`);

      const checkpoint = view.state;
      expect(checkpoint.syncCursor).toBeDefined();
      await view.close();
      complete("export-question", asking);
      const notes = "What should the export include?";
      complete("notes-question", { text: notes, asyncQuestions: [{ title: notes, options: [] }] });
      gw.worker.finish(threadId, turnId);

      const finished = await eventually(
        () => gw.api.getThread({ threadId }),
        (result) => result.thread?.lastTurnStatus === "completed",
      );

      expect(finished.thread?.lastTurnStatus).toBe("completed");
      view = await open(checkpoint);
      await view.until(
        (s) => s.turns.some((t) => t.id === turnId && t.status === "completed") && s.interactions.length > 0,
      );
      expect(view.state.interactions).toHaveLength(1);
      const late = view.state.interactions[0]!;
      expect(late).toMatchObject({ turnId, asynchronous: true, status: "pending" });
      expect(mobileWork(view.state, turnId).running).toBe(0);
      const lateForm = mobileQuestions(late);
      expect(lateForm).toMatchObject([{ question: notes, kind: "text", other: true }]);
      gw.worker.holdTurns = false;
      const reply = "Include only the November records.";

      const file = (
        await phone.uploadAttachment({ name: "november.csv", data: new TextEncoder().encode("id,date\n1,11-12") })
      ).attachment!;

      const answer = currentAnswer(lateForm[0]!, [], reply)!;
      await answerQuestions(
        phone,
        late,
        [answer],
        false,
        {
          [answer.id]: { text: reply, mentions: [], quotes: [], attachments: [file] },
        },
        { provider: Provider.CODEX, providerProfileId: "", model: "gpt-5.5", effort: "high", serviceTier: "" },
      );
      await view.until(
        (s) => !s.interactions.length && s.turns.some((turn) => turn.id !== turnId && turn.status === "completed"),
      );
      expect(view.state.turns).toHaveLength(2);
      const next = view.state.turns.find((turn) => turn.id !== turnId)!;
      expect(next.sourceKind).toBe("answer");
      expect(gw.worker.turnSettings.get(next.id)).toEqual({ model: "gpt-5.5", effort: "high" });
      const input = gw.worker.started.get(next.id);
      expect(input?.text).toContain(`${notes}\n${reply}`);
      expect(input?.attachments.map((upload) => upload.attachmentId)).toEqual([file.id]);
      expect(input?.text).toContain(`/${file.id}/november.csv`);
      expect(view.state.steers).toHaveLength(1);
    } finally {
      await view.close();
    }
  }, 20_000);

  test("additional question tools and long question sets use the shared answer contract", async () => {
    const source = await start();
    const requestId = Bun.randomUUIDv7();

    const extended = [
      ...questions,
      { id: "fifth", question: "Fifth answer?" },
      { id: "sixth", question: "Last answer?" },
    ];

    gw.worker.ask({
      ...source,
      requestId,
      kind: InteractionKind.QUESTION,
      toolName: "custom_question",
      requestJson: JSON.stringify({ questions: extended }),
    });

    const state = await eventually(
      () => snapshot(source.threadId),
      (s) => s.interactions.some((q) => q.requestId === requestId),
    );

    const interaction = state.interactions.find((q) => q.requestId === requestId)!;

    expect(mobileQuestions(interaction)).toHaveLength(6);
    await answerQuestions(
      client(),
      interaction,
      mobileQuestions(interaction).map((q) => ({ id: q.id, kind: "text", text: "Answered on mobile" })),
    );
    await answered(interaction, Array(6).fill("Answered on mobile"));
    gw.worker.finish(source.threadId, source.turnId);
  }, 20_000);

  test("paired phones allow, deny, grant a session and submit or decline MCP forms", async () => {
    const source = await start();

    for (const response of [
      { allow: true },
      { allow: false, message: "Denied by the user" },
      { allow: true, allowForSession: true },
    ]) {
      const requestId = Bun.randomUUIDv7();

      gw.worker.ask({
        ...source,
        requestId,
        kind: InteractionKind.PERMISSION,
        toolName: "shell",
        requestJson: JSON.stringify({ command: "git status", cwd: "/repo" }),
      });
      await eventually(
        () => snapshot(source.threadId),
        (s) => s.interactions.some((q) => q.requestId === requestId),
      );
      const result = await client().answerInteraction({ requestId, ...response });

      expect(result.interaction?.status).toBe(response.allow ? "allowed" : "declined");
      const delivered = await eventually(async () => gw.worker.interactionResponses.get(requestId), Boolean);

      expect(delivered).toMatchObject(response);
      expect((await snapshot(source.threadId)).interactions.some((q) => q.requestId === requestId)).toBe(false);
    }

    for (const response of [
      { answerJson: JSON.stringify({ name: "Mobile", count: 3, enabled: false }) },
      { cancelled: true },
    ]) {
      const requestId = Bun.randomUUIDv7();

      gw.worker.ask({
        ...source,
        requestId,
        kind: InteractionKind.ELICITATION,
        toolName: "mcp_form",
        requestJson: JSON.stringify({
          message: "Choose settings",
          requestedSchema: {
            type: "object",
            required: ["name"],
            properties: { name: { type: "string" }, count: { type: "integer" }, enabled: { type: "boolean" } },
          },
        }),
      });
      await eventually(
        () => snapshot(source.threadId),
        (s) => s.interactions.some((q) => q.requestId === requestId),
      );
      const result = await client().answerInteraction({ requestId, ...response });

      expect(result.interaction?.status).toBe(response.cancelled ? "cancelled" : "answered");
      const delivered = await eventually(async () => gw.worker.interactionResponses.get(requestId), Boolean);

      expect(delivered).toMatchObject(response);
    }

    gw.worker.finish(source.threadId, source.turnId);
  }, 20_000);

  test("another owner's paired device cannot see or answer a request; revoked device cannot answer", async () => {
    const source = await start();
    const interaction = await ask("ask_user", source);
    const other = await pair();
    const ownerId = Bun.randomUUIDv7();
    await query(
      "INSERT INTO users(id,email,display_name,role) VALUES ($1,$2,'Other','user')",
      ownerId,
      `${ownerId}@example.test`,
    );
    await query("UPDATE mobile_devices SET owner_user_id=$1 WHERE id=$2", ownerId, other.device!.id);
    await expect(client(other.deviceToken).getThread({ threadId: source.threadId })).rejects.toMatchObject({
      code: Code.Unauthenticated,
    });
    await expect(answerQuestions(client(other.deviceToken), interaction, [], true)).rejects.toMatchObject({
      code: Code.Unauthenticated,
    });
    const revoked = await pair();
    await gw.api.revokeMobileDevice({ id: revoked.device!.id });
    await expect(answerQuestions(client(revoked.deviceToken), interaction, [], true)).rejects.toMatchObject({
      code: Code.Unauthenticated,
    });
    const foreignThread = Bun.randomUUIDv7();
    const foreignRequest = Bun.randomUUIDv7();
    await query(
      `INSERT INTO threads(id,root_thread_id,owner_user_id,project_id,kind,runtime,provider,worker_id,workspace_id,cwd,status)
       SELECT $1::uuid,$1::uuid,$2::uuid,project_id,'main',runtime,provider,worker_id,workspace_id,cwd,'idle'
       FROM threads WHERE id=$3::uuid`,
      foreignThread,
      ownerId,
      source.threadId,
    );
    await query(
      `INSERT INTO interaction_requests(id,thread_id,kind,tool_name,request,routed_to)
       SELECT $1::uuid,$2::uuid,kind,tool_name,request,'human' FROM interaction_requests WHERE id=$3::uuid`,
      foreignRequest,
      foreignThread,
      interaction.requestId,
    );
    await expect(
      answerQuestions(client(), { ...interaction, requestId: foreignRequest, threadId: foreignThread }, [], true),
    ).rejects.toMatchObject({ code: Code.NotFound });
    expect(await query("SELECT status FROM interaction_requests WHERE id=$1", foreignRequest)).toEqual([
      { status: "pending" },
    ]);

    expect((await snapshot(source.threadId)).interactions).toHaveLength(1);
    await answerQuestions(client(), interaction, [], true);
    gw.worker.finish(source.threadId, source.turnId);
  }, 20_000);

  test("a human-routed subagent question can be answered while viewing its parent", async () => {
    const parent = await start("Parent");

    const result = parseObject(
      (
        await gw.worker.callTool({
          ...parent,
          tool: "spawn_thread",
          args: { title: "Route reviewer", prompt: "Ask a question", interactions: "human", notify: false },
        })
      ).content,
    );

    const source = { threadId: str(result["thread_id"]), turnId: str(result["turn_id"]) };
    await eventually(
      () => snapshot(source.threadId),
      (s) => s.turns.some((t) => t.status === "running"),
    );
    const interaction = await ask("ask_user", source);
    expect(interaction.routedTo).toBe("human");

    const children = async () =>
      (await client().listThreads({ sidebarOnly: true })).threads.filter(
        (thread) => thread.parentThreadId === parent.threadId && hasChildRequests(thread),
      );

    expect(await children()).toMatchObject([
      {
        id: source.threadId,
        title: "Route reviewer",
        pendingInteractions: 0,
      },
    ]);
    const abort = new AbortController();

    const watch = childRequestUpdates(
      client().watchThread(
        { threadId: source.threadId, requestsOnly: true, pageSize: 1 },
        { signal: abort.signal, timeoutMs: 5000 },
      ),
    );

    try {
      expect((await watch.next()).value).toMatchObject({ requests: [{ requestId: interaction.requestId }], items: [] });
      await answerQuestions(
        client(),
        interaction,
        mobileQuestions(interaction).map((q) => ({ id: q.id, kind: "skipped" })),
      );
      expect(await watch.next()).toMatchObject({ done: false, value: undefined });
    } finally {
      abort.abort();
      await watch.return();
    }

    await answered(interaction, ["Skipped", "Skipped", "Skipped", "Skipped"]);
    expect(await children()).toHaveLength(0);
    gw.worker.finish(source.threadId, source.turnId);
    gw.worker.finish(parent.threadId, parent.turnId);
  }, 20_000);

  test("dismissal and expiry are enforced by the gateway", async () => {
    const source = await start();
    const dismissed = await ask("request_user_input", source);
    await answerQuestions(client(), dismissed, [], true);
    expect(await query("SELECT status FROM interaction_requests WHERE id=$1", dismissed.requestId)).toEqual([
      { status: "cancelled" },
    ]);
    const expiring = await ask("request_user_input", source);
    await query("UPDATE interaction_requests SET expires_at=now()-interval '1 second' WHERE id=$1", expiring.requestId);
    await expect(answerQuestions(client(), expiring, [], true)).rejects.toMatchObject({
      code: Code.FailedPrecondition,
    });
    expect(await query("SELECT status FROM interaction_requests WHERE id=$1", expiring.requestId)).toEqual([
      { status: "expired" },
    ]);
    gw.worker.finish(source.threadId, source.turnId);
  }, 20_000);

  test("a paired device answers all sources after a gateway restart with the worker's running turns", async () => {
    const sources = [];
    const interactions = [];

    for (const tool of ["AskUserQuestion", "request_user_input", "ask_user"]) {
      const source = await start();
      sources.push(source);
      interactions.push(await ask(tool, source));
    }

    const storage = {
      pg: gw.pg,
      secretsKey: gw.secretsKey,
      workerId: gw.workerId,
      workerCredential: gw.workerCredential,
    };

    unmount();
    await network.close();
    await gw.close(true);
    // Reconnect the worker's declared live turns, as the same process does after a gateway outage.
    gw = await startTestGateway({
      storage,
      worker: { hello: { capabilities: ["running_turns"], runningTurns: sources } },
    });
    await mount();

    for (const interaction of interactions) {
      const recovered = (await snapshot(interaction.threadId)).interactions.find(
        (q) => q.requestId === interaction.requestId,
      )!;

      expect(recovered.status).toBe("pending");
      await answerQuestions(
        client(),
        recovered,
        mobileQuestions(recovered).map((q) => ({ id: q.id, kind: "text", text: "After restart" })),
      );
      await answered(recovered, Array(4).fill("After restart"));
    }

    for (const source of sources) gw.worker.finish(source.threadId, source.turnId);
  }, 60_000);
});
