import { describe, expect, test } from "bun:test";
import { InteractionKind } from "@canopy/contracts";
import { GatewayStore } from "@canopy/gateway/store";
import type { JsonObject } from "@canopy/domain";
import { Schema } from "effect";
import { SqlClient } from "effect/sql";
import { botsSuite, lastInput, reply, tool } from "./support/bots.ts";
import { eventually } from "./support/gateway.ts";
import { botTestDatabases } from "./support/harness-bots.ts";

describe.each(botTestDatabases)("bot approvals for delegated threads on %s", (database) => {
  const { suite, add, read, send, settled } = botsSuite({ database });

  test("a completion callback archives the thread the bot started for the owner without approval", async () => {
    const bot = await add("Archive coordinator", { approvalPolicy: "full_auto" });
    const ownerTask = "Check the export and archive the thread when it finishes.";
    const decodeStart = Schema.decodeSync(Schema.fromJsonString(Schema.Struct({ thread_id: Schema.String })));
    let threadId = "";

    suite.model = async (input) => {
      const last = input.messages.at(-1);

      if (input.turn?.client_request_id.startsWith("thread:"))
        return last?.role === "tool"
          ? reply(`Archive result: ${last.text}`)
          : tool("archive_thread", { thread_id: threadId });

      if (last?.role === "tool") {
        threadId = decodeStart(last.text).thread_id;

        return reply("The export check has started.");
      }

      if (lastInput(input) === ownerTask)
        return tool("start_thread", {
          project_id: suite.projectId,
          workspace_id: suite.workspaceId,
          provider: "codex",
          provider_instance: "bots-test",
          prompt: "Check the export.",
        });

      return reply("Acknowledged.");
    };

    await send(bot.id, ownerTask);

    const chat = await eventually(
      () => read(bot.id),
      (c) =>
        c.approvals.length > 0 || c.messages.some((m) => m.senderId === bot.id && m.text.startsWith("Archive result:")),
      10_000,
    );

    expect(chat.approvals).toHaveLength(0);
    expect(chat.messages).toContainEqual(
      expect.objectContaining({ senderId: bot.id, text: expect.stringContaining("Archive result:") }),
    );
    expect((await suite.gw.api.getThread({ threadId })).thread?.status).toBe("archived");
  }, 15_000);

  async function active(title: string, previous = "") {
    const [row] = await eventually(
      () =>
        suite.gw.runtime.runPromise(
          SqlClient.SqlClient.use(
            (sql) =>
              sql<{
                thread_id: string;
                id: string;
              }>`SELECT t.thread_id,t.id FROM turns t JOIN threads th ON th.id=t.thread_id
          WHERE th.title=${title} AND t.status='running' AND (t.id || '')<>${previous}`,
          ),
        ),
      (rows) => rows.length === 1,
    );

    if (!row) throw new Error("Missing delegated turn");

    return { threadId: row.thread_id, turnId: row.id };
  }

  test("a completion after a skipped card includes the adjacent owner's chat reply without sending it to the thread", async () => {
    const worker = suite.currentWorker;
    const bot = await add("Profile coordinator", { approvalPolicy: "full_auto" });
    const title = "Collect public links";
    const links = "https://social.example/profile https://people.example/public";
    const request = Bun.randomUUIDv7();
    let report = "";

    suite.model = async (input) => {
      const current = lastInput(input);

      if (input.messages.at(-1)?.role === "tool") return reply("Recorded.");

      if (current === title)
        return tool("start_thread", {
          title,
          project_id: suite.projectId,
          workspace_id: suite.workspaceId,
          provider: "codex",
          provider_instance: "bots-test",
          prompt: title,
        });

      if (input.turn?.client_request_id.endsWith(":" + request))
        return tool("ask_user", { question: "Share both profile links." });

      if (input.turn?.client_request_id.startsWith("thread:")) report = current;

      return reply("Received.");
    };

    worker.holdTurns = true;

    try {
      await send(bot.id, title);
      const start = await active(title);

      const ask = await worker.callTool({
        ...start,
        tool: "ask_user",
        callId: request,
        args: {
          wait: false,
          questions: [{ id: "links", header: "Links", kind: "text", question: "Which profiles?" }],
        },
      });

      expect(ask.isError).toBe(false);

      const card = await eventually(
        async () => (await read(bot.id)).approvals.find((a) => a.status === "pending" && a.kind === "question"),
        Boolean,
      );

      if (!card) throw new Error("Missing owner question");
      await suite.gw.api.answerBotApproval({ approvalId: card.id, approve: false });
      await settled(bot.id);
      await send(bot.id, links);
      await settled(bot.id);
      worker.finish(start.threadId, start.turnId, "Waiting for the profiles.");
      expect(await eventually(async () => report, Boolean)).toContain(links);
      await settled(bot.id);

      const pending = await suite.gw.runtime.runPromise(
        GatewayStore.use((s) => s.pendingInteractions(start.threadId, [request])),
      );

      expect(pending[0]?.status).toBe("pending");
    } finally {
      worker.holdTurns = false;
      await suite.current.bots.remove(bot.id);
    }
  }, 20_000);

  test("a renewed delegation recovers the owner's exact card answer after expiry without bypassing approval", async () => {
    const { api, runtime } = suite.gw;
    const worker = suite.currentWorker;
    const bot = await add("Application coordinator", { approvalPolicy: "full_auto" });
    const title = "Prepare the application";
    const links = "https://profiles.example/a/?ref=one&view=public https://social.example/b";
    const profile = { id: "founder", header: "Founder", kind: "text", question: "Which public profiles?" };
    const team = { id: "teamsize", header: "Team", kind: "text", question: "How many team members?" };
    const size = "Three members";

    const answer = `1. Share both public profile links.
${links}

2. How many team members?
${size}`;

    const first = Bun.randomUUIDv7();
    const renewed = Bun.randomUUIDv7();
    const changed = Bun.randomUUIDv7();
    const afterRefusal = Bun.randomUUIDv7();
    const seen = new Map<string, string>();
    let threadId = "";

    suite.model = async (input) => {
      const current = lastInput(input);
      const last = input.messages.at(-1);
      const request = input.turn?.client_request_id.split(":")[2];

      if (last?.role === "tool") {
        if (request === first && last.text.includes(links))
          return tool("send_message", { thread_id: threadId, delivery: "queue", text: "Repeat the expired question." });

        return reply("Recorded.");
      }

      if (current === title)
        return tool("start_thread", {
          title,
          project_id: suite.projectId,
          workspace_id: suite.workspaceId,
          provider: "codex",
          provider_instance: "bots-test",
          prompt: title,
        });

      if (request === first)
        return tool("ask_user", {
          questions: [{ question: "Share both public profile links." }, { question: team.question }],
        });

      if (request) seen.set(request, current);

      if (request === renewed && current.includes(links))
        return tool("answer_interaction", {
          thread_id: threadId,
          request_id: renewed,
          answers: [
            { id: "founder", kind: "text", text: links },
            { id: "teamsize", kind: "text", text: size },
          ],
        });

      return reply("Waiting.");
    };

    worker.holdTurns = true;

    try {
      await send(bot.id, title);
      const start = await active(title);
      threadId = start.threadId;

      const waiting = worker.callTool({
        ...start,
        tool: "ask_user",
        callId: first,
        args: { questions: [profile, team], wait: true },
      });

      const card = await eventually(
        async () => (await read(bot.id)).approvals.find((a) => a.status === "pending" && a.kind === "question"),
        Boolean,
      );

      if (!card) throw new Error("Missing owner question");
      const expired = await runtime.runPromise(GatewayStore.use((s) => s.expireInteraction(first, threadId)));
      expect(expired?.status).toBe("expired");
      await waiting;
      worker.finish(threadId, start.turnId, "The question expired.");
      await api.answerBotApproval({ approvalId: card.id, approve: true, answer });
      const next = await active(title, start.turnId);
      expect(next.threadId).toBe(threadId);

      const ask = (callId: string, question: string) =>
        worker.callTool({
          ...next,
          tool: "ask_user",
          callId,
          args: { wait: false, questions: [{ ...profile, question }, team] },
        });

      expect((await ask(changed, "Which private profiles?")).isError).toBe(false);
      expect(await eventually(async () => seen.get(changed), Boolean)).toBeDefined();
      expect(seen.get(changed)).not.toContain(links);
      expect((await ask(renewed, profile.question)).isError).toBe(false);
      expect(await eventually(async () => seen.get(renewed), Boolean)).toContain(links);

      expect(seen.get(renewed)).toContain(size);

      const proposal = await eventually(
        async () => (await read(bot.id)).approvals.find((a) => a.status === "pending"),
        Boolean,
      );

      if (!proposal) throw new Error("Missing approval for the proposed answer");
      expect(proposal.kind).toBe("approval");
      expect(proposal.prompt).toContain(links);
      const pending = await runtime.runPromise(GatewayStore.use((s) => s.pendingInteractions(threadId, [renewed])));
      expect(pending[0]?.status).toBe("pending");
      await api.answerBotApproval({ approvalId: proposal.id, approve: false });
      await settled(bot.id);
      expect((await ask(afterRefusal, profile.question)).isError).toBe(false);
      expect(await eventually(async () => seen.get(afterRefusal), Boolean)).toBeDefined();
      expect(seen.get(afterRefusal)).not.toContain(links);
      await settled(bot.id);
      worker.finish(threadId, next.turnId, "No action taken.");
    } finally {
      worker.holdTurns = false;
      await suite.current.bots.remove(bot.id);
    }
  }, 25_000);

  test.each(["same bot", "different bot"] as const)(
    "an approved answer to a watched turn from the %s",
    async (source) => {
      const { api, runtime } = suite.gw;
      const worker = suite.currentWorker;
      const bot = await add("Report coordinator", { approvalPolicy: "full_auto" });
      const sameBot = source === "same bot";
      const answerer = sameBot ? bot : await add("Format coordinator", { approvalPolicy: "full_auto" });
      const start = `Check the sample export with the ${source}`;
      const decision = "Use the short format";
      const result = "The sample export is ready.";
      const acknowledgment = "I passed on the format choice.";
      const report = "The agent confirms that the sample export is ready.";
      const questionId = Bun.randomUUIDv7();
      let targetThread = "";

      const findMessage = (text: string, botId = bot.id) =>
        eventually(
          async () => (await read(botId)).messages.find((m) => m.senderId === botId && m.text === text),
          Boolean,
        );

      suite.model = async (input) => {
        const last = input.messages.at(-1);
        const prompt = lastInput(input);

        if (last?.role === "tool") return reply(last.text.includes(questionId) ? acknowledgment : "Delegated.");

        if (prompt === start)
          return tool("start_thread", {
            title: start,
            project_id: suite.projectId,
            workspace_id: suite.workspaceId,
            provider: "codex",
            provider_instance: "bots-test",
            prompt: start,
          });

        if (prompt === decision)
          return tool("answer_interaction", {
            thread_id: targetThread,
            request_id: questionId,
            answers: [{ id: "format", kind: "text", text: decision }],
          });

        return reply(prompt.includes(result) ? report : "What format should the agent use?");
      };

      worker.holdTurns = true;

      try {
        await send(bot.id, start);

        const [started] = await eventually(
          () =>
            runtime.runPromise(
              SqlClient.SqlClient.use(
                (sql) => sql<{ threadId: string; turnId: string }>`
                SELECT th.id AS "threadId", t.id AS "turnId" FROM threads th JOIN turns t ON t.thread_id=th.id
                WHERE th.title=${start} AND t.status='running'`,
              ),
            ),
          (rows) => rows.length === 1,
        );

        if (!started) throw new Error("The delegated turn did not start");
        const { threadId, turnId } = started;
        targetThread = threadId;

        const question = await worker.callTool({
          threadId,
          turnId,
          tool: "ask_user",
          callId: questionId,
          args: {
            wait: false,
            questions: [{ id: "format", header: "Format", kind: "text", question: "Which format should I use?" }],
          },
        });

        expect(question.isError, question.content).toBe(false);
        expect(await findMessage("What format should the agent use?")).toBeDefined();
        await send(answerer.id, decision);

        const card = await eventually(
          async () => (await read(answerer.id)).approvals.find((a) => a.status === "pending"),
          Boolean,
        );

        if (!card) throw new Error("The bot did not request approval to answer");
        expect(card.prompt).toContain(`Answer: ${decision}`);
        await api.answerBotApproval({ approvalId: card.id, approve: true });

        const delivery = await eventually(
          () =>
            runtime.runPromise(
              SqlClient.SqlClient.use(
                (sql) => sql<{ turn_id: string; status: string }>`
                SELECT s.turn_id, s.status FROM interaction_requests q JOIN turn_steers s ON s.id=q.answer_steer_id
                WHERE q.id=${questionId} AND q.status='answered'`,
              ),
            ),
          (rows) => rows[0]?.status === "delivered",
        );

        expect(delivery).toEqual([{ turn_id: turnId, status: "delivered" }]);
        expect(await findMessage(acknowledgment, answerer.id)).toBeDefined();
        worker.finish(threadId, turnId, result);

        if (sameBot) {
          expect(await findMessage(report)).toMatchObject({ senderId: bot.id, recipientId: "user" });
        } else {
          const closed = await eventually(
            () =>
              runtime.runPromise(
                SqlClient.SqlClient.use(
                  (sql) => sql<{ callbacks: number }>`
                  SELECT CAST(count(t.id) AS INTEGER) AS callbacks FROM bot_thread_watches w
                  LEFT JOIN bot_turns t ON t.bot_id=w.bot_id AND t.client_request_id='thread:' || w.call_id
                  WHERE w.target_turn_id=${turnId} AND w.delivered GROUP BY w.call_id`,
                ),
              ),
            (rows) => rows.length > 0,
          );

          expect(closed).toEqual([{ callbacks: 0 }]);
        }
      } finally {
        worker.holdTurns = false;
        await suite.current.bots.remove(bot.id);

        if (!sameBot) await suite.current.bots.remove(answerer.id);
      }
    },
    20_000,
  );

  test("only the bot that started a turn can decide its one-time permission without owner approval", async () => {
    const { api, runtime } = suite.gw;
    const worker = suite.currentWorker;
    const author = await add("Permission coordinator", { approvalPolicy: "always" });
    const peer = await add("Permission observer", { approvalPolicy: "full_auto" });
    const title = "Inspect the export";
    let args: JsonObject = {};
    const callbackRequest = Bun.randomUUIDv7();
    let callbackThread = "";

    suite.model = async (input) => {
      if (input.messages.at(-1)?.role === "tool") return reply("Done.");
      const prompt = lastInput(input);

      if (prompt === title)
        return tool("start_thread", {
          project_id: suite.projectId,
          workspace_id: suite.workspaceId,
          provider: "codex",
          provider_instance: "bots-test",
          title,
          prompt,
        });

      if (prompt.includes(callbackRequest))
        return tool("answer_interaction", { thread_id: callbackThread, request_id: callbackRequest, allow: true });

      return prompt === "Answer the request" ? tool("answer_interaction", args) : reply("Received.");
    };

    const card = (botId: string) =>
      eventually(async () => (await read(botId)).approvals.find((a) => !a.threadId && a.status === "pending"), Boolean);

    const decideCard = async (botId: string, approve: boolean) => {
      const proposed = await card(botId);

      if (!proposed) throw new Error("Missing bot approval for the proposed action");
      await api.answerBotApproval({ approvalId: proposed.id, approve });

      return proposed;
    };

    worker.holdTurns = true;

    try {
      await send(author.id, title);
      expect((await decideCard(author.id, true)).prompt).toContain("Starting");

      const [started] = await eventually(
        () =>
          runtime.runPromise(
            SqlClient.SqlClient.use(
              (sql) =>
                sql<{ thread_id: string; turn_id: string }>`SELECT th.id AS thread_id, u.id AS turn_id
        FROM threads th JOIN turns u ON u.thread_id=th.id WHERE th.title=${title} AND u.status='running'`,
            ),
          ),
        (rows) => rows.length === 1,
      );

      if (!started) throw new Error("The delegated turn did not start");
      const { thread_id: threadId, turn_id: turnId } = started;

      const ask = async (id: string, kind: InteractionKind, sourceTurn: string) => {
        worker.ask({
          threadId,
          turnId: sourceTurn,
          requestId: id,
          kind,
          toolName: "shell",
          requestJson: '{"command":"pwd"}',
        });

        const pending = await eventually(
          async () => (await runtime.runPromise(GatewayStore.use((s) => s.pendingInteractions(threadId, [id]))))[0],
          Boolean,
        );

        expect(pending?.status).toBe("pending");
      };

      const propose = async (botId: string, id: string, fields: JsonObject) => {
        args = { thread_id: threadId, request_id: id, ...fields };
        await send(botId, "Answer the request");
      };

      const request = Bun.randomUUIDv7();
      await ask(request, InteractionKind.PERMISSION, turnId);
      await propose(peer.id, request, { allow: true });
      expect((await decideCard(peer.id, false)).prompt).toContain("Decision: Allow");
      await propose(author.id, request, { allow: true, allow_for_session: true });
      expect((await decideCard(author.id, false)).prompt).toContain("Allow for this session");
      await propose(author.id, request, { allow: false });
      expect(
        await eventually(async () => worker.interactionAnswers.find((a) => a.requestId === request), Boolean),
      ).toEqual({ requestId: request, allow: false });

      callbackThread = threadId;
      worker.ask({
        threadId,
        turnId,
        requestId: callbackRequest,
        kind: InteractionKind.PERMISSION,
        toolName: "shell",
        requestJson: '{"command":"pwd"}',
      });
      expect(
        await eventually(async () => worker.interactionAnswers.find((a) => a.requestId === callbackRequest), Boolean),
      ).toEqual({ requestId: callbackRequest, allow: true });

      const opaque = Bun.randomUUIDv7();
      await ask(opaque, InteractionKind.ELICITATION, turnId);
      await propose(author.id, opaque, { allow: true });
      expect((await decideCard(author.id, false)).prompt).toContain("Needs approval");
      expect(worker.interactionAnswers.some((a) => a.requestId === opaque)).toBe(false);

      worker.finish(threadId, turnId);
      const next = await api.sendMessage({ threadId, text: "Owner follow-up", clientRequestId: Bun.randomUUIDv7() });
      const nextId = next.turn!.id;
      const ownerRequest = Bun.randomUUIDv7();
      await ask(ownerRequest, InteractionKind.PERMISSION, nextId);
      await propose(author.id, ownerRequest, { allow: true });
      expect((await decideCard(author.id, true)).prompt).toContain("Decision: Allow");
      expect(
        await eventually(async () => worker.interactionAnswers.find((a) => a.requestId === ownerRequest), Boolean),
      ).toEqual({ requestId: ownerRequest, allow: true });
    } finally {
      worker.holdTurns = false;
      await suite.current.bots.remove(author.id);
      await suite.current.bots.remove(peer.id);
    }
  }, 30_000);
});
