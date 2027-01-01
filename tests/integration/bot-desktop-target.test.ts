import { expect, test } from "bun:test";
import { AgentTool, Provider } from "@canopy/contracts";
import { Effect, Schema } from "effect";
import { historyReset } from "../../apps/gateway/src/bots/store-summary-reset.ts";
import type { BotModel } from "../../apps/gateway/src/bots/types.ts";
import { reply, tool } from "./support/bots.ts";
import { enableDesktop } from "./support/desktop-automation.ts";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const decode = Schema.decodeSync(Schema.fromJsonString(Schema.Json));

async function setup(gw: ScriptedTestGateway) {
  await enableDesktop(gw);
  const { workerId, credential } = await gw.addWorker("Office");

  const office = await gw.connect(workerId, credential, "darwin", {
    hello: { scratchRoot: "", capabilities: ["agent_tools_v1"] },
  });

  for (const worker of [gw.worker, office])
    worker.handlers.set("runAgentTool", (_command, respond) => {
      respond(true, { agentTool: { operation: "snapshot", text: "Calendar" } });
    });

  office.link.send({
    case: "agentToolsReport",
    value: { tools: [{ tool: AgentTool.DESKTOP, installed: true, ready: true, version: "1.3.1" }] },
  });

  expect(
    await eventually(
      async () =>
        (await gw.api.getOverview({})).workers.some(
          (w) => w.id === workerId && w.agentTools.some((t) => t.tool?.ready) && w.appliedVersion > 0n,
        ),
      Boolean,
    ),
  ).toBe(true);
  await gw.api.setAgentToolEnabled({ workerId, tool: AgentTool.DESKTOP, enabled: true });

  const { bot } = await gw.api.createBot({
    clientRequestId: crypto.randomUUID(),
    configuration: {
      name: "Desktop helper",
      shape: "round",
      color: "#22aaff",
      workerId: gw.workerId,
      provider: Provider.CODEX,
      providerInstance: "native",
      model: "gpt-6.1-sol",
      approvalPolicy: "full_access",
      threadPermission: "full_auto",
    },
  });

  gw.core.bots.start();

  return { botId: bot!.id, configuration: bot!.configuration!, office: workerId };
}

test("list_workers remembers the approved private computer across a parked choice, without fallback after removal or reset", async () => {
  let model: BotModel = async () => reply("Received");

  const gw = await startScriptedSqliteTestGateway({
    botModel: (input) => model(input),
    worker: { hello: { host: { os: "darwin" }, capabilities: ["agent_tools_v1"] } },
  });

  try {
    const { botId, configuration, office } = await setup(gw);
    const read = () => gw.core.bots.run((s) => s.conversation(gw.userId, botId));
    const send = (text: string) => gw.api.sendBotMessage({ botId, text, clientRequestId: crypto.randomUUID() });

    const pending = async () => {
      const card = await eventually(async () => (await read()).approvals.find((a) => a.status === "pending"), Boolean);

      if (!card) throw new Error("Missing Desktop decision");

      return card;
    };

    const desktop = (worker_id: string) => tool("use_desktop", { worker_id, operation: "snapshot", app: "Calendar" });

    const lists = new Map<string, string>();

    model = async (input) => {
      const turn = input.turn!;
      const last = input.messages.at(-1)!;

      if (turn.input === "List computers") {
        if (last.role !== "tool") return tool("list_workers");
        lists.set(turn.id, last.text);
      }

      if (last.role === "tool") return reply("Received");

      if (turn.client_request_id.startsWith("parked:")) return desktop(office);

      if (turn.input === "Check my calendar")
        return tool("ask_user", { question: "Which computer?", options: ["Office", "Laptop"] });

      return turn.input === "Use my laptop" ? desktop(gw.workerId) : reply("Received");
    };

    const list = async () => {
      const { turnId } = await send("List computers");
      const chat = await eventually(read, (state) => !state.working);
      expect(chat.working).toBe(false);

      const result = lists.get(turnId);

      if (!result) throw new Error("Missing list_workers response");

      return decode(result);
    };

    await send("Use my laptop");
    const first = await pending();
    expect(first.ruleOptions[0]).toMatchObject({ kind: "desktop", targetId: gw.workerId });
    await gw.api.answerBotApproval({ approvalId: first.id, approve: true });
    expect(await list()).toContainEqual(expect.objectContaining({ id: gw.workerId, last_desktop_target: true }));

    await send("Check my calendar");
    const choice = await pending();
    expect(choice).toMatchObject({ kind: "question", parked: true });
    await gw.api.answerBotApproval({ approvalId: choice.id, approve: true, answer: "Office" });
    const card = await pending();
    expect(card.ruleOptions[0]).toMatchObject({ kind: "desktop", targetId: office });
    await gw.api.answerBotApproval({ approvalId: card.id, approve: true });
    expect(await list()).toContainEqual(
      expect.objectContaining({
        id: office,
        last_desktop_target: true,
        agent_tools: { desktop: "ready", browser: "no_workspace", device: "no_workspace" },
        direct_tools: { desktop: "ready", browser: "not_reported", device: "not_reported" },
      }),
    );

    await send("Use my laptop");
    const denied = await pending();
    expect(denied.ruleOptions[0]).toMatchObject({ kind: "desktop", targetId: gw.workerId });
    await gw.api.answerBotApproval({ approvalId: denied.id, approve: false });
    expect(await list()).toContainEqual(expect.objectContaining({ id: office, last_desktop_target: true }));

    await gw.api.updateUserSettings({
      expectedVersion: (await gw.api.getSettings({})).user!.version,
      modules: { enabled: ["bots"] },
    });
    expect(await list()).toContainEqual(
      expect.objectContaining({
        id: office,
        last_desktop_target: true,
        agent_tools: { desktop: "ready", browser: "threads_unavailable", device: "threads_unavailable" },
        direct_tools: { desktop: "ready", browser: "not_reported", device: "not_reported" },
      }),
    );

    await gw.api.updateBot({ botId, configuration: { ...configuration, threadPermission: "read_only" } });
    const restricted = await list();
    expect(restricted).toContainEqual(
      expect.objectContaining({ id: office, agent_tools: expect.objectContaining({ desktop: "read_only" }) }),
    );
    expect(JSON.stringify(restricted)).not.toContain("last_desktop_target");
    expect(JSON.stringify(restricted)).not.toContain("direct_tools");
    await gw.api.updateBot({ botId, configuration });

    await gw.api.setAgentToolEnabled({ workerId: office, tool: AgentTool.DESKTOP, enabled: false });
    expect(await list()).toContainEqual(
      expect.objectContaining({
        id: office,
        last_desktop_target: true,
        agent_tools: expect.objectContaining({ desktop: "disabled" }),
      }),
    );

    await gw.api.revokeWorker({ workerId: office });
    await gw.api.archiveWorker({ workerId: office });
    const remaining = await list();
    expect(remaining).toMatchObject([{ id: gw.workerId, last_desktop_target_missing: true }]);
    expect(JSON.stringify(remaining)).not.toContain(office);
    expect(remaining).not.toContainEqual(expect.objectContaining({ last_desktop_target: true }));

    await gw.runtime.runPromise(
      historyReset((store) =>
        Effect.gen(function* () {
          const job = yield* store.begin(gw.userId, botId, crypto.randomUUID());
          yield* store.commit(gw.userId, job.resetId, "A new calendar task");
        }),
      ),
    );
    const fresh = await list();
    expect(fresh).toMatchObject([{ id: gw.workerId }]);
    expect(JSON.stringify(fresh)).not.toContain("last_desktop_target");
  } finally {
    await gw.close();
  }
}, 25_000);
