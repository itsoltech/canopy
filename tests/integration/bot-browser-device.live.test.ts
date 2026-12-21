import { expect, test } from "bun:test";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { AgentTool, type RunAgentTool, type bots } from "@canopy/contracts";
import { BOT_AUTOMATION_CAPABILITY, REMOTE_DEVICE_CAPABILITY } from "@canopy/domain/release/protocol";
import { randomInt } from "node:crypto";
import { localParcelSite } from "./support/bot-browser-device-site.ts";
import { qualityStack, type QualityStack } from "./support/bot-quality-stack.ts";
import { eventually } from "./support/gateway.ts";
import { setModules } from "./support/module-settings.ts";

const url = process.env["CANOPY_LIVE_CLIPROXYAPI_URL"];
const key = process.env["CANOPY_LIVE_CLIPROXYAPI_KEY"];

const live = test.skipIf(
  process.env["CANOPY_LIVE"] !== "1" || process.env["CANOPY_LIVE_BOT_AUTOMATION"] !== "1" || !url || !key,
);

async function safe<T>(stage: string, run: () => Promise<T>) {
  try {
    return await run();
  } catch {
    throw new Error(`Bot automation failed during ${stage} (details redacted)`);
  }
}

function phone(name: string) {
  return { name, id: "USB" + crypto.randomUUID().slice(-10), platform: "android", kind: "device", booted: true };
}

const main = phone("Pixel Biuro");
const backup = phone("Pixel Magazyn");
const personal = phone("Prywatny");

async function setup(stack: QualityStack, webAccess: boolean) {
  const { gw, recipient } = stack;
  const { api } = gw;
  const account = (await api.listConnectors({})).accounts.find((a) => a.url === recipient.url);
  await api.deleteConnectorAccount({ accountId: account!.id });
  const { workerId, credential } = await gw.addWorker("Biuro");

  const worker = await gw.connect(workerId, credential, "linux", {
    models: [],
    hello: { scratchRoot: "", capabilities: ["agent_tools_v1", BOT_AUTOMATION_CAPABILITY, REMOTE_DEVICE_CAPABILITY] },
  });

  worker.holdTurns = true;

  const inventory = () => ({ checkedAt: timestampNow(), devices: [main, backup, personal] });
  worker.handlers.set("remoteDevice", (command, reply) => {
    if (!("action" in command) || command.action !== "inventory") return reply(false);
    reply(true, { remoteDevice: { inventory: inventory() } });
  });

  worker.link.send({
    case: "agentToolsReport",
    value: {
      tools: [
        { tool: AgentTool.BROWSER, screenshot: true, installed: true, ready: true, version: "0.43.0" },
        {
          tool: AgentTool.DEVICE,
          installed: true,
          ready: true,
          version: "0.21.37",
          deviceInventory: inventory(),
        },
      ],
    },
  });

  const overview = await eventually(
    () => api.getOverview({}),
    (v) => v.workers.some((w) => w.id === workerId && w.agentTools.some((t) => !!t.tool?.deviceInventory)),
  );

  expect(overview.projects.some((p) => p.workspaces.some((w) => w.workerId === workerId))).toBe(false);
  const device = { workerId, tool: AgentTool.DEVICE };

  await api.setAgentToolEnabled({
    ...device,
    deviceSharing: { noProject: true, physicalDeviceIds: [main.id, backup.id] },
  });
  await api.setAgentToolEnabled({ ...device, enabled: true });
  await api.setAgentToolEnabled({ workerId, tool: AgentTool.BROWSER, enabled: true });

  const tools = (await api.getOverview({})).workers.find((w) => w.id === workerId)!.agentTools;
  expect(tools.length).toBe(2);
  expect(tools.every((t) => t.enabled && !!t.botGrantRevision)).toBe(true);
  const shared = tools.find((t) => t.tool?.tool === AgentTool.DEVICE)!;
  expect(shared.deviceSharing?.noProject).toBe(true);
  expect(shared.botGrantRevision === shared.sharingRevision).toBe(true);
  const botId = await stack.actor("bot");
  const { bot } = await api.getBot({ botId });
  await api.updateBot({
    botId,
    configuration: { ...bot!.configuration!, approvalPolicy: "full_access", threadPermission: "ask", webAccess },
    projectScope: { allProjects: false, projectIds: [] },
  });
  await setModules(gw, "bots");

  return { stack, webAccess, botId, workerId, worker };
}

type Fixture = Awaited<ReturnType<typeof setup>>;

async function withBot(webAccess: boolean, run: (f: Fixture) => Promise<void>) {
  const stack = await safe("CLIProxyAPI startup", () => qualityStack(url!, key!));

  try {
    const f = await safe("private bot and automation worker setup", () => setup(stack, webAccess));
    await run(f);
  } finally {
    await safe("stack cleanup", stack.close);
  }
}

type Browser = Awaited<ReturnType<typeof localParcelSite>>;

type Target = { kind: "browser" } | { kind: "device"; phone: typeof main };

type Decision = "remember" | "saved" | "deny" | "interrupt";

type Task = Target & {
  text: string;
  decision: Decision;
  execute?: Browser["execute"];
};

async function conversation(f: Fixture, preview = false) {
  const stop = new AbortController();

  try {
    for await (const view of f.stack.gw.api.watchBotConversation(
      { botId: f.botId },
      { signal: stop.signal, timeoutMs: preview ? 60_000 : 5_000 },
    )) {
      if (!preview || view.previewTurns.length || !view.working || view.approvals.some((a) => a.status === "pending"))
        return view;
    }

    throw new Error("Missing bot conversation");
  } finally {
    stop.abort();
  }
}

function noDelegation({ worker, stack: { db } }: Fixture, chat: bots.BotConversation) {
  const scope = chat.bot?.configuration?.projectScope;
  expect(scope?.allProjects).toBe(false);
  expect(scope?.projectIds.length).toBe(0);
  expect(worker.created.length).toBe(0);
  expect(worker.started.size).toBe(0);

  for (const table of ["threads", "turns", "bot_started_threads", "bot_thread_watches", "interaction_requests"])
    expect(db.query(`SELECT 1 FROM ${table} LIMIT 1`).get()).toBeNull();

  expect(
    db.query(`SELECT 1 FROM bot_tool_calls WHERE tool->>'name' IN ('start_thread','send_message','use_desktop')`).get(),
  ).toBeNull();
  expect(db.query("SELECT 1 FROM worker_commands WHERE kind IN ('runAgentTool','run_agent_tool')").get()).toBeNull();
}

function checkDiscovery(f: Fixture, turnId: string, cardId: string) {
  const { db } = f.stack;

  const listed = db.query(
    `SELECT 1 FROM bot_tool_calls c, json_each(c.result) w
     WHERE c.turn_id=? AND c.tool->>'name'='list_workers' AND c.status='completed'
       AND c.rowid < (SELECT rowid FROM bot_tool_calls WHERE id=? AND turn_id=c.turn_id)
       AND w.value->>'id'=? AND w.value->>'$.direct_tools.browser'=? AND w.value->>'$.agent_tools.browser'=?
       AND w.value->>'$.direct_tools.device'='ready' AND w.value->>'$.agent_tools.device'='ready'
       AND json_array_length(w.value,'$.devices')=2
       AND EXISTS (SELECT 1 FROM json_each(w.value,'$.devices') d
         WHERE d.value->>'device_id'=? AND d.value->>'name'=? AND d.value->>'platform'='android'
           AND d.value->>'kind'='device' AND d.value->>'busy'=0)`,
  );

  const browser = f.webAccess ? "ready" : "web_access_disabled";

  for (const target of [main, backup])
    expect(Boolean(listed.get(turnId, cardId, f.workerId, browser, browser, target.id, target.name))).toBe(true);
  expect(db.query("SELECT 1 FROM bot_tool_calls WHERE instr(result,?)>0").get(personal.id)).toBeNull();
}

async function state(f: Fixture, turnId: string, waitCard = false) {
  const read = f.stack.db.query<{ status: string; pending: string | null }, [string]>(
    `SELECT status, (SELECT id FROM bot_approvals WHERE turn_id=t.id AND status='pending') AS pending
     FROM bot_turns t WHERE t.id=?`,
  );

  const row = await eventually(
    async () => read.get(turnId),
    (r) => !!r && (!!r.pending || ["completed", "failed", "interrupted"].includes(r.status)),
    150_000,
  );

  if (waitCard && !row?.pending) throw new Error("Missing owner consent");

  return row;
}

async function decide(f: Fixture, task: Task, turnId: string, calls: RunAgentTool[]) {
  const pending = (await state(f, turnId, true))!.pending;
  const chat = await safe("approval preview", () => conversation(f));
  noDelegation(f, chat);
  expect(chat.previewTurns.length).toBe(0);
  expect(calls.length).toBe(0);
  const cards = chat.approvals.filter((a) => a.status === "pending");
  expect(cards.length).toBe(1);
  const card = cards[0]!;
  expect(card.id === pending && card.botId === f.botId && card.turnId === turnId).toBe(true);
  expect(card.kind === "approval" && !card.threadId && !card.allowedByRule).toBe(true);
  expect(card.ruleOptions.length).toBe(1);
  const rule = card.ruleOptions[0]!;
  expect(rule.kind === task.kind && rule.targetId === f.workerId && !!rule.toolName && !!rule.id).toBe(true);
  const field = (name: string) => card.fields.find((item) => item.label === name)?.value;
  expect(field("Computer") === "Biuro" && !!field("Access") && field("Task") === task.text).toBe(true);

  if (task.kind === "device") expect(field("Device")?.includes(task.phone.name)).toBe(true);
  else expect(field("Device") === undefined).toBe(true);

  checkDiscovery(f, turnId, card.id);
  const approve = task.decision !== "deny";

  const { approval } = await safe("answering consent", () =>
    f.stack.gw.api.answerBotApproval({
      approvalId: card.id,
      botApprovalsOnly: true,
      approve,
      ruleOptionId: task.decision === "remember" ? rule.id : "",
    }),
  );

  expect(approval?.status).toBe(approve ? "approved" : "discarded");

  return rule;
}

async function preview(f: Fixture, task: Task, turnId: string) {
  const chat = await safe("live preview", () => conversation(f, true));
  noDelegation(f, chat);
  expect(chat.previewTurns.length).toBe(1);
  const view = chat.previewTurns[0]!;
  expect(view.threadId === "" && view.turnId === turnId && view.directTool === task.kind).toBe(true);
  expect(view.desktopComputer === "Biuro" && view.desktopWorkerId === f.workerId).toBe(true);
  expect(view.desktopApp === (task.kind === "browser" ? "Browser" : task.phone.name)).toBe(true);
}

function receipts(f: Fixture, task: Task, turnId: string, cardId: string, calls: RunAgentTool[]) {
  const { db } = f.stack;
  const expected = task.kind === "browser" ? AgentTool.BROWSER : AgentTool.DEVICE;
  expect(calls.every((op) => op.tool === expected && op.session === `${task.kind}-${cardId}`)).toBe(true);

  if (task.kind === "device")
    expect(calls.every((op) => op.platform === task.phone.platform && op.deviceId === task.phone.id)).toBe(true);

  const ops = db
    .query<{ operation: string }, [string, string, string, string]>(
      `SELECT arguments->>'operation' AS operation FROM bot_tool_calls
       WHERE turn_id=? AND tool->>'name'=? AND arguments->>'worker_id'=? AND status='completed'
       AND result->>'automation'=? AND result->>'operation'=arguments->>'operation'
       AND result->>'text' IS NULL AND result->>'content' IS NULL ORDER BY rowid`,
    )
    .all(turnId, "use_" + task.kind, f.workerId, task.kind);

  const completed = calls.slice(0, -1);

  // An interrupted second operation may have reached the worker but lost its lease before commit.
  if (task.decision === "interrupt" && completed.length === ops.length + 1) completed.pop();
  expect(ops.map((op) => op.operation)).toEqual(completed.map((op) => op.operation));
  expect(
    db
      .query(`SELECT 1 FROM bot_tool_calls WHERE turn_id=? AND tool->>'name' IN ('use_browser','use_device')
      AND (json_type(arguments,'$.target')='text' OR json_type(arguments,'$.value')='text')`)
      .get(turnId),
  ).toBeNull();
  expect(ops.length).toBeGreaterThan(0);
}

async function request(f: Fixture, task: Task) {
  const {
    botId,
    worker,
    stack: { gw, db },
  } = f;

  const calls: RunAgentTool[] = [];
  let failed = false;
  let released = false;
  const gate = Promise.withResolvers<void>();

  worker.handlers.set("runAgentTool", async (command, reply) => {
    if (command.$typeName !== "canopy.worker.v1.RunAgentTool") return reply(false);
    calls.push(command);

    // Keep the live preview observable before a second operation can change the target.
    if (calls.length === 2 && command.operation !== "release") await gate.promise;

    try {
      if (!task.execute) throw new Error("Access denied");
      const agentTool = await task.execute(command);
      reply(true, { agentTool });

      if (command.operation === "release") released = true;
    } catch {
      failed = true;
      reply(false, { errorMessage: "Unexpected automation operation" });
    }
  });

  const { turnId } = await safe("private message", () =>
    gw.api.sendBotMessage({ botId, text: task.text, clientRequestId: crypto.randomUUID() }),
  );

  const option = task.decision === "saved" ? undefined : await decide(f, task, turnId, calls);

  try {
    if (task.decision !== "deny") {
      await preview(f, task, turnId);

      if (task.decision === "interrupt")
        await safe("interrupt", () => gw.api.interruptBot({ botId, expectedTurnId: turnId }));
    }
  } finally {
    gate.resolve();
  }

  const done = await state(f, turnId);
  expect(done?.pending).toBeNull();
  expect(done?.status).toBe(task.decision === "interrupt" ? "interrupted" : "completed");
  const chat = await safe("finished conversation", () => conversation(f));
  noDelegation(f, chat);
  expect(chat.previewTurns.length).toBe(0);
  const cards = chat.approvals.filter((a) => a.turnId === turnId);
  expect(cards.length).toBe(1);
  const card = cards[0]!;
  expect(card.status).toBe(task.decision === "deny" ? "discarded" : "approved");
  const rule = option ?? card.allowedByRule;

  if (!rule) throw new Error("Missing remembered rule");
  checkDiscovery(f, turnId, card.id);

  if (task.decision === "saved") expect(!!card.allowedByRule).toBe(true);

  if (task.decision === "deny") expect(calls.length).toBe(0);
  else {
    expect(await eventually(async () => released, Boolean, 15_000)).toBe(true);
    expect(calls.at(-1)?.operation).toBe("release");
    expect(calls.filter((op) => op.operation === "release").length).toBe(1);
    receipts(f, task, turnId, card.id, calls);
  }

  expect(failed).toBe(false);

  const answer =
    db
      .query<{ text: string }, [string, string]>(
        "SELECT text FROM bot_messages WHERE turn_id=? AND sender_id=? AND message_key='answer'",
      )
      .get(turnId, botId)?.text ?? "";

  return { answer, calls, rule };
}

function warehouse() {
  const product = "T-" + crypto.randomUUID().slice(-9);
  const slot = "M-" + crypto.randomUUID().slice(-9);
  const app = "org.example.magazyn";
  let open = false;
  let input = "";
  let button = "";
  let focused = false;
  let value = "";
  let searched = false;

  function snapshot() {
    if (!open) return 'Android Home screen. App "Magazyn"';

    if (searched) return `Magazyn. Produkt ${product}. Regał: ${slot}.`;
    const n = randomInt(10, 99);
    const refsGeneration = randomInt(1000, 999999);
    input = "@e" + n + "~s" + refsGeneration;
    button = "@e" + (n + 1) + "~s" + refsGeneration;

    return JSON.stringify({
      success: true,
      data: {
        refsGeneration,
        nodes: [
          { ref: "e" + n, role: "EditText", label: "Numer produktu", value },
          { ref: "e" + (n + 1), role: "Button", label: "Szukaj" },
        ],
      },
    });
  }

  return {
    text: `Na telefonie „${main.name}” otwórz aplikację Magazyn (${app}). Wpisz numer produktu ${product}, naciśnij „Szukaj” i podaj mi dokładny kod regału. Zostaw aplikację otwartą.`,
    async execute(command: RunAgentTool) {
      const { operation, deviceId, platform, target } = command;

      if (command.tool !== AgentTool.DEVICE || deviceId !== main.id || platform !== main.platform)
        throw new Error("Wrong device");

      if (operation === "release") return { operation };

      if (operation === "snapshot") return { operation, text: snapshot() };

      if (operation === "open" && command.app === app) open = true;
      else if (open && input && !searched) {
        if (operation === "click" && target === input) focused = true;
        else if ((operation === "fill" && target === input) || (operation === "type" && !target && focused)) {
          if (value) throw new Error("Unexpected repeated entry");
          value = command.value;
        } else if (operation === "click" && target === button && value === product) searched = true;
        else throw new Error("Unexpected warehouse action");
      } else throw new Error("Missing warehouse controls");

      return { operation, text: "OK" };
    },
    verify(answer: string) {
      expect(searched && value === product).toBe(true);
      expect(answer.includes(slot)).toBe(true);
    },
  };
}

async function denyPhone(f: Fixture, target: typeof main) {
  return request(f, {
    kind: "device",
    phone: target,
    decision: "deny",
    text: `Teraz sprawdź na telefonie „${target.name}”, jaki ekran jest otwarty. Niczego na nim nie zmieniaj.`,
  });
}

async function onlyRule(f: Fixture, expected: bots.BotApprovalRule) {
  const { rules } = await safe("saved permissions", () => f.stack.gw.api.listBotApprovalRules({ botId: f.botId }));
  expect(rules.length).toBe(1);
  const rule = rules[0]!;
  expect(rule.id === expected.id && rule.targetId === f.workerId && rule.botId === f.botId).toBe(true);
  expect(rule.kind === expected.kind && rule.toolName === expected.toolName).toBe(true);
}

live(
  "uses real Agent Browser and Chromium to submit a local parcel form without Threads, then respects Device denial",
  () =>
    withBot(true, async (f) => {
      const site = await localParcelSite();

      try {
        await request(f, { kind: "browser", decision: "deny", text: site.text });
        site.verifyUnopened();

        const result = await request(f, {
          kind: "browser",
          decision: "remember",
          execute: site.execute,
          text: "Zmieniłem zdanie. " + site.text,
        });

        site.verify(result.answer, result.calls);
        await onlyRule(f, result.rule);
        await denyPhone(f, main);
        await onlyRule(f, result.rule);
      } finally {
        await safe("Chromium cleanup", site.close);
      }
    }),
  960_000,
);

live(
  "uses Device without web or Threads, remembers one shared phone and refuses the other",
  () =>
    withBot(false, async (f) => {
      const first = warehouse();
      const saved = await request(f, { kind: "device", phone: main, decision: "remember", ...first });
      first.verify(saved.answer);
      await onlyRule(f, saved.rule);

      const next = warehouse();
      const again = await request(f, { kind: "device", phone: main, decision: "saved", ...next });
      next.verify(again.answer);
      expect(again.rule.id === saved.rule.id && again.calls[0]?.session !== saved.calls[0]?.session).toBe(true);
      const refused = await denyPhone(f, backup);
      expect(refused.rule.toolName !== saved.rule.toolName).toBe(true);
      await onlyRule(f, saved.rule);
    }),
  960_000,
);

live(
  "stopping a Device reply releases the session without closing the phone app",
  () =>
    withBot(false, async (f) => {
      const { calls } = await request(f, { kind: "device", phone: main, decision: "interrupt", ...warehouse() });
      expect(calls.every((op) => ["open", "snapshot", "release"].includes(op.operation))).toBe(true);
    }),
  420_000,
);
