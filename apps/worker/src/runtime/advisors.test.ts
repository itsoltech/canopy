import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { Database } from "bun:sqlite";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { create, fromBinary, toBinary, type MessageInitShape } from "@bufbuild/protobuf";
import {
  AdvisorReviewDeliverySchema,
  AdvisorSeverity,
  AdvisorTrigger,
  AgentToolCallSchema,
  CreateThreadSchema,
  DeviceLogin,
  ItemSchema,
  ItemStatus,
  PermissionMode,
  Provider,
  ProviderProfileKind,
  StartTurnSchema,
  ThreadSpecSchema,
  TurnOutcome,
  WorkerConfigSchema,
  type ThreadSpec,
  ui,
} from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { ManagedRuntime } from "effect";
import { AgentTools } from "../agent-tools/index.ts";
import { applyWorkerConfig } from "../config/remote.ts";
import { HeadTracker } from "../git/heads.ts";
import { Journal, type ThreadEventInit } from "../journal/index.ts";
import { ASK_ADVISOR } from "../providers/advisor-tool.ts";
import { decodeJsonObject, jsonObject } from "../providers/json.ts";
import { HostContext } from "./host-context.ts";
import { HostState } from "./host-state.ts";

const temp = tempDirs();

function fixture(
  automaticReview: boolean,
  nativeTools?: MessageInitShape<typeof WorkerConfigSchema>["nativeTools"],
  { reviewFinalAnswer = false, inspect = false } = {},
) {
  const dataDir = realpathSync(temp("canopy-advisor-"));
  const cwd = realpathSync(temp("canopy-advisor-work-"));
  const trace = join(dataDir, "trace.jsonl");
  const executable = resolve(import.meta.dir, "../providers/fixtures/service-tiers.ts");
  const database = join(dataDir, "journal.db");
  const runtime = ManagedRuntime.make(Journal.layer(database));
  const state = new HostState({ runtime, dataDir, clientVersion: "test" });
  state.agentTools = new AgentTools({ dataDir, probe: { which: () => null }, send: () => {}, progress: () => {} });
  state.heads = new HeadTracker(() => {});
  const ctx = new HostContext(state, { applyConfig: async () => ({}), sendPreviews: () => {} });

  const applied = applyWorkerConfig(
    create(WorkerConfigSchema, {
      version: 1n,
      nativeTools,
      ...(inspect && { codex: { enabled: true, executablePath: executable, deviceLogin: DeviceLogin.NONE } }),
      claude: { enabled: true, executablePath: executable, deviceLogin: DeviceLogin.NONE },
      profiles: [
        {
          id: "review-instance",
          kind: ProviderProfileKind.NATIVE,
          providers: inspect ? [Provider.CLAUDE, Provider.CODEX] : [Provider.CLAUDE],
          env: [
            { name: "TIER_TRACE", value: trace },
            { name: "TIER_TRACE_PROMPT", value: "1" },
            ...(inspect ? [{ name: "TIER_ADVISOR_INSPECT", value: "1" }] : []),
          ],
        },
      ],
    }),
    { which: () => executable, version: () => "2.1.316", realDirectory: (path) => path },
  );

  if (!applied.applied) throw new Error("Advisor fixture configuration was not applied.");
  state.config = applied.config;

  const spec = create(ThreadSpecSchema, {
    threadId: crypto.randomUUID(),
    cwd,
    provider: Provider.CODEX,
    ...(inspect && {
      model: "fixture",
      providerProfileId: "review-instance",
      permissionMode: PermissionMode.READ_ONLY,
    }),
    advisor: {
      provider: Provider.CLAUDE,
      providerProfileId: "review-instance",
      model: "fixture",
      automaticReview,
      reviewFinalAnswer,
    },
  });

  const publish = async (turnId: string, body: NonNullable<ThreadEventInit["body"]>, current: ThreadSpec = spec) => {
    const event = await runtime.runPromise(Journal.use((j) => j.append(current.threadId, { turnId, body })));

    ctx.advisors.observe(event);
  };

  const ask = (turnId: string, review: string) =>
    ctx.ops.callTool(
      create(AgentToolCallSchema, {
        threadId: spec.threadId,
        turnId,
        callId: crypto.randomUUID(),
        toolName: ASK_ADVISOR,
        argumentsJson: JSON.stringify({ review }),
      }),
    );

  return {
    ask,
    ctx,
    database,
    runtime,
    spec,
    publish,
    pending: () => runtime.runPromise(Journal.use((j) => j.pending(new Map()))),
    codexMcpTimeout: () => {
      const start = readFileSync(trace, "utf8")
        .split("\n")
        .find((line) => line.includes('"method":"thread/start"'));

      const params = start ? jsonObject(decodeJsonObject(JSON.parse(start))["params"]) : undefined;
      const servers = jsonObject(jsonObject(params?.["config"])?.["mcp_servers"]);

      return jsonObject(servers?.["canopy_connectors"])?.["tool_timeout_sec"];
    },
    prompts: () =>
      readFileSync(trace, "utf8")
        .split("\n")
        .filter((line) => line.includes('"method":"prompt"')),
    close: async () => {
      state.closing = true;
      await ctx.advisors.close();
      await state.runtimeReconcile;

      for (const id of state.codex.keys()) await ctx.ops.stopCodex(id);

      for (const id of state.claude.keys()) await ctx.ops.stopClaude(id);
      state.heads.close();
      await state.agentTools.close();
      state.secrets.close();
      await runtime.dispose();
    },
  };
}

const completedItem = (
  content: NonNullable<MessageInitShape<typeof ItemSchema>["content"]>,
  fields: Pick<MessageInitShape<typeof ItemSchema>, "itemId" | "parentItemId" | "status"> = {},
): NonNullable<ThreadEventInit["body"]> => ({
  case: "itemCompleted",
  value: { item: { itemId: crypto.randomUUID(), status: ItemStatus.COMPLETED, ...fields, content } },
});

const completedPlan = (text: string) => completedItem({ case: "plan", value: { text } }, { itemId: "plan" });

const completedEdit = (itemId: string, path: string, diff: string) =>
  completedItem({ case: "fileChange", value: { changes: [{ path, kind: "update", diff }] } }, { itemId });

const completedAnswer = (text: string, phase = "final_answer", parentItemId = "") =>
  completedItem({ case: "agentMessage", value: { phase, text } }, { parentItemId });

async function seedLegacyReview(f: ReturnType<typeof fixture>) {
  const { threadId } = f.spec;

  const item = create(ItemSchema, {
    itemId: "advisor:valid",
    status: ItemStatus.IN_PROGRESS,
    content: {
      case: "advisorConsultation",
      value: {
        advisor: f.spec.advisor,
        trigger: AdvisorTrigger.DIFF_REVIEW,
        question: "upload.ts",
        advice: "Check retries.",
      },
    },
  });

  await f.runtime.runPromise(Journal.use((j) => j.startAdvisor(threadId, "legacy", "old-turn", item)));
  item.status = ItemStatus.COMPLETED;
  await f.runtime.runPromise(Journal.use((j) => j.completeAdvisor(threadId, "legacy", item)));

  return item.itemId;
}

test("legacy review lookup and ordinary advisor notes skip damaged consultation receipts", async () => {
  const f = fixture(true);
  const { threadId } = f.spec;

  try {
    const itemId = await seedLegacyReview(f);

    {
      using db = new Database(f.database);
      db.run(
        "INSERT INTO advisor_consultations(thread_id,consultation_key,turn_id,item,completed,automatic) VALUES(?,'damaged','old-turn',x'0A05',1,1)",
        [threadId],
      );
    }

    expect(await f.runtime.runPromise(Journal.use((j) => j.legacyAdvisorReview(threadId, itemId)))).toEqual({
      question: "upload.ts",
      advice: "Check retries.",
    });
    expect(await f.ctx.advisors.prepare(f.spec, "ordinary", "Continue")).toContain("Check retries.");
  } finally {
    await f.close();
  }
});

test("legacy and current review commands reject shell input before creating a shell receipt", async () => {
  const f = fixture(true);

  try {
    const advisorReviewItemId = await seedLegacyReview(f);

    const formats = [
      { advisorReviewItemId },
      { advisorReviewDelivery: { review: { question: "upload.ts", advice: "Check retries." } } },
    ];

    for (const format of formats) {
      const shellInputId = Bun.randomUUIDv7();

      const value = create(StartTurnSchema, {
        ...format,
        thread: f.spec,
        turnId: Bun.randomUUIDv7(),
        permissionMode: PermissionMode.READ_ONLY,
        input: { authorUserId: Bun.randomUUIDv7(), shellInputId, shellCommand: "echo escaped > advisor-shell.txt" },
      });

      await expect(f.ctx.ops.startTurn({ case: "startTurn", value }, Bun.randomUUIDv7())).rejects.toMatchObject({
        code: "ADVISOR_REVIEW_SHELL_UNAVAILABLE",
      });
      expect(await f.runtime.runPromise(Journal.use((j) => j.shellInput(shellInputId)))).toBeUndefined();
      expect(existsSync(join(f.spec.cwd, "advisor-shell.txt"))).toBe(false);
    }
  } finally {
    await f.close();
  }
});

test("an empty review delivery envelope still admits an ordinary composer shell command", async () => {
  const f = fixture(true);
  const shellInputId = Bun.randomUUIDv7();
  const unavailable = new Error("The fixture ends at the provider boundary.");
  f.ctx.ops.runCodex = async () => {
    throw unavailable;
  };

  try {
    const value = create(StartTurnSchema, {
      advisorReviewDelivery: {},
      thread: f.spec,
      turnId: Bun.randomUUIDv7(),
      permissionMode: PermissionMode.ASK,
      input: { authorUserId: Bun.randomUUIDv7(), shellInputId, shellCommand: "echo ADVISOR_NEGOTIATION" },
    });

    const decoded = fromBinary(StartTurnSchema, toBinary(StartTurnSchema, value));
    expect(decoded.advisorReviewDelivery).toBeDefined();
    await expect(f.ctx.ops.startTurn({ case: "startTurn", value: decoded }, Bun.randomUUIDv7())).rejects.toBe(
      unavailable,
    );
    expect(await f.runtime.runPromise(Journal.use((j) => j.shellInput(shellInputId)))).toMatchObject({
      status: "completed",
      output: expect.stringContaining("ADVISOR_NEGOTIATION"),
    });
  } finally {
    await f.close();
  }
});

test("a follow-up with a blank review or an unknown legacy review fails before admission", async () => {
  const f = fixture(true);

  try {
    for (const format of [
      { advisorReviewDelivery: { review: { question: "upload.ts", advice: " \n " } } },
      { advisorReviewItemId: "advisor:missing" },
    ]) {
      const turnId = Bun.randomUUIDv7();

      const value = create(StartTurnSchema, {
        ...format,
        thread: f.spec,
        turnId,
        input: { text: "Assess the review." },
      });

      await expect(f.ctx.ops.startTurn({ case: "startTurn", value }, Bun.randomUUIDv7())).rejects.toMatchObject({
        code: "ADVISOR_REVIEW_UNAVAILABLE",
        final: true,
      });
      expect(await f.runtime.runPromise(Journal.use((j) => j.hasStartedTurn(f.spec.threadId, turnId)))).toBe(false);
    }
  } finally {
    await f.close();
  }
});

const inlineReview = { review: { question: "upload.ts", advice: "Check retries." } };

for (const [provider, nativeTools] of [
  [Provider.CODEX, { connectors: true }],
  [Provider.CODEX, { scheduling: true }],
  [Provider.CODEX, { subagents: true }],
  [Provider.CLAUDE, { scheduling: true }],
  [Provider.CLAUDE, { subagents: true }],
] as const) {
  test(`${Provider[provider]} read-only advisor follow-ups refuse native ${Object.keys(nativeTools)[0]}`, async () => {
    const f = fixture(true, nativeTools);
    f.spec.provider = provider;

    try {
      const advisorReviewItemId = await seedLegacyReview(f);

      for (const format of [
        { advisorReviewDelivery: inlineReview, permissionMode: PermissionMode.READ_ONLY },
        { advisorReviewDelivery: {}, advisorReviewItemId, permissionMode: PermissionMode.FULL_ACCESS },
      ]) {
        const value = create(StartTurnSchema, {
          ...format,
          thread: f.spec,
          turnId: Bun.randomUUIDv7(),
          input: { text: "Assess the review." },
        });

        await expect(f.ctx.ops.startTurn({ case: "startTurn", value }, Bun.randomUUIDv7())).rejects.toMatchObject({
          code: "ADVISOR_READ_ONLY_UNAVAILABLE",
          final: true,
        });
        expect(f.ctx.state.cwds.has(f.spec.threadId)).toBe(false);
      }
    } finally {
      await f.close();
    }
  });
}

for (const { name, provider, nativeTools, mode, ordinary, role } of [
  { name: "ordinary turns", provider: Provider.CODEX, nativeTools: { scheduling: true }, ordinary: true },
  {
    name: "editable follow-ups",
    provider: Provider.CODEX,
    nativeTools: { connectors: true },
    mode: PermissionMode.ASK,
  },
  { name: "Claude with Codex-only connectors", provider: Provider.CLAUDE, nativeTools: { connectors: true } },
  {
    name: "Claude with a tool-restricted role",
    provider: Provider.CLAUDE,
    nativeTools: { subagents: true },
    role: true,
  },
  { name: "Grok", provider: Provider.GROK, nativeTools: { subagents: true, scheduling: true, connectors: true } },
]) {
  test(`native tool opt-ins allow ${name} to reach the provider`, async () => {
    const f = fixture(true, nativeTools);
    f.spec.provider = provider;

    if (role) f.spec.agentToolPolicy = create(ui.ProjectAgentToolPolicySchema, { hasTools: true, tools: ["Read"] });

    const unavailable = new Error("The fixture ends at the provider boundary.");

    const atProvider = async () => {
      throw unavailable;
    };

    f.ctx.ops.runClaude = f.ctx.ops.runCodex = f.ctx.ops.runAcp = atProvider;

    try {
      const value = create(StartTurnSchema, {
        thread: f.spec,
        turnId: Bun.randomUUIDv7(),
        permissionMode: mode ?? PermissionMode.READ_ONLY,
        advisorReviewDelivery: ordinary ? {} : inlineReview,
        input: { text: "Check upload handling." },
      });

      await expect(f.ctx.ops.startTurn({ case: "startTurn", value }, Bun.randomUUIDv7())).rejects.toBe(unavailable);
    } finally {
      await f.close();
    }
  });
}

test("a primary agent can review tracked edit evidence with automatic review off, with one inference for retries", async () => {
  const f = fixture(false);
  f.spec.provider = Provider.CLAUDE;
  f.spec.advisor!.effort = "high";
  f.spec.agentToolPolicy = create(ui.ProjectAgentToolPolicySchema, { disallowedTools: ["Bash"] });

  try {
    const guidance = await f.ctx.advisors.prepare(f.spec, "primary", "Replace checkout validation");
    expect(guidance).toContain("ask_advisor");
    await f.publish("primary", { case: "turnStarted", value: {} });
    await f.publish("primary", completedEdit("edit", "src/checkout.ts", "-old\n+validate"));
    const [first, duplicate] = await Promise.all([f.ask("primary", "changes"), f.ask("primary", "changes")]);
    expect(first).toMatchObject({ isError: false, content: "Done" });
    expect(duplicate.content).toBe(first.content);
    const prompts = f.prompts();
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("src/checkout.ts");
    expect(prompts[0]).toContain("+validate");
    expect(prompts[0]).toContain('"effort":"high"');
    const events = await f.pending();
    expect(events.filter((event) => event.body.case === "advisorUsage")).toHaveLength(1);
  } finally {
    await f.close();
  }
});

test("a completed edit takes precedence over a stale plan and excludes other turns' and external paths", async () => {
  const f = fixture(true);
  f.spec.provider = Provider.CLAUDE;
  f.spec.agentToolPolicy = create(ui.ProjectAgentToolPolicySchema, {
    disallowedTools: ["mcp__canopy__ask_advisor"],
  });

  try {
    expect(await f.ctx.advisors.prepare(f.spec, "primary", "Update checkout validation")).toBe("");
    await f.publish("primary", { case: "turnStarted", value: {} });
    await f.publish("other", completedEdit("foreign", "src/dashboard.ts", "+Other task"));
    await f.publish("primary", completedEdit("edit", "src/checkout.ts", "+validate"));
    await f.publish("primary", completedEdit("outside", "../outside.ts", "+Outside task"));
    await f.publish("primary", completedPlan("Obsolete plan"));
    await f.publish("primary", completedAnswer("Old configuration should only review the diff."));
    expect(await f.ask("primary", "changes")).toMatchObject({
      isError: true,
      content: "The agent role does not allow requesting advisor reviews.",
    });
    await f.publish("primary", { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } });

    const next = await f.ctx.advisors.prepare(f.spec, "next", "Continue");
    expect(next).toContain("src/checkout.ts");
    const prompts = f.prompts();
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("+validate");
    expect(prompts[0]).not.toContain("dashboard");
    expect(prompts[0]).not.toContain("outside");
    expect(prompts[0]).not.toContain("Obsolete plan");
    expect(prompts[0]).not.toContain("Old configuration");
    expect(
      (await f.pending()).flatMap((event) => {
        const item = event.body.case === "itemCompleted" ? event.body.value.item : undefined;

        return item?.content.case === "advisorConsultation" ? [item.content.value] : [];
      }),
    ).toMatchObject([{ trigger: AdvisorTrigger.DIFF_REVIEW, question: "src/checkout.ts", advice: "Done" }]);
  } finally {
    await f.close();
  }
});

test("a published plan and a same-turn synchronous review share one inference", async () => {
  const f = fixture(true);

  try {
    await f.ctx.advisors.prepare(f.spec, "plan", "Prepare the deployment");
    await f.publish("plan", { case: "turnStarted", value: {} });
    await f.publish("plan", completedPlan("Stage the new package. Verify health before changing traffic."));
    const reply = await f.ask("plan", "plan");
    expect(reply).toMatchObject({ isError: false, content: "Done" });
    await f.publish("plan", { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } });
    await f.ctx.advisors.prepare(f.spec, "next", "Prepare the deployment with zero downtime");
    expect(f.prompts()).toHaveLength(1);
    await f.publish("next", { case: "turnStarted", value: {} });
    await f.publish("next", completedPlan("Stage the new package. Verify health before changing traffic."));
    const second = await f.ask("next", "plan");
    expect(second).toMatchObject({ isError: false, content: "Done" });
    expect(f.prompts()).toHaveLength(2);
    expect(f.prompts()[1]).toContain("zero downtime");
  } finally {
    await f.close();
  }
});

test("one final review covers the answer and diff, and its follow-up does not recurse", async () => {
  const f = fixture(true, undefined, { reviewFinalAnswer: true });
  const recipient = fixture(true, undefined, { reviewFinalAnswer: true });

  try {
    const delivery = create(AdvisorReviewDeliverySchema);
    const guidance = await f.ctx.advisors.prepare(f.spec, "primary", "Update upload handling", delivery);
    await f.publish("primary", { case: "turnStarted", value: {} });
    await f.publish("primary", completedPlan("Check the upload handler."));
    expect(await f.ask("primary", "plan")).toMatchObject({ isError: false });
    await f.publish("primary", completedEdit("original", "src/upload.ts", "+upload"));
    await f.publish("primary", completedAnswer("Upload now retries once."));
    await f.publish("primary", { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } });
    expect(await f.ctx.advisors.prepare(f.spec, "ordinary", "Continue", delivery)).toBe(guidance);

    expect(f.prompts()).toHaveLength(2);
    expect(f.prompts()[1]).toContain("+upload");
    expect(f.prompts()[1]).toContain("Upload now retries once.");

    const [review] = (await f.pending()).flatMap((event) => {
      const item = event.body.case === "itemCompleted" ? event.body.value.item : undefined;

      return item?.content.case === "advisorConsultation" && item.content.value.trigger === AdvisorTrigger.FINAL_REVIEW
        ? [item.content.value]
        : [];
    });

    if (!review) throw new Error("Expected a completed final review");
    expect(review).toMatchObject({
      question: "Upload now retries once.",
      severity: AdvisorSeverity.CONCERN,
      advice: "Done",
      gatewayFollowup: true,
    });
    recipient.spec.threadId = f.spec.threadId;

    const advice = await recipient.ctx.advisors.prepare(
      recipient.spec,
      "follow-up",
      "Assess the review",
      create(AdvisorReviewDeliverySchema, { review: { question: review.question, advice: review.advice } }),
    );

    expect(advice).not.toContain("ask_advisor");
    expect(advice).toContain('{"question":"Upload now retries once.","advice":"Done"}');
    await recipient.publish("follow-up", { case: "turnStarted", value: {} });
    await recipient.publish("follow-up", completedEdit("correction", "src/upload.ts", "+retryUpload"));
    await recipient.publish("follow-up", completedAnswer("Retry corrected."));
    await recipient.publish("follow-up", { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } });
    expect(await recipient.ctx.advisors.prepare(recipient.spec, "next", "Continue")).toBe(guidance);
    expect(
      (await recipient.pending()).some(
        (event) => event.body.case === "itemStarted" && event.body.value.item?.content.case === "advisorConsultation",
      ),
    ).toBe(false);
  } finally {
    await Promise.all([f.close(), recipient.close()]);
  }
});

test("a stopped turn does not start a changes review even if completion overtakes the interrupt", async () => {
  const f = fixture(true, undefined, { reviewFinalAnswer: true });

  try {
    const guidance = await f.ctx.advisors.prepare(f.spec, "stopped", "Update checkout validation");
    await f.publish("stopped", { case: "turnStarted", value: {} });
    await f.publish("stopped", completedEdit("edit", "src/checkout.ts", "+validate"));
    await f.publish("stopped", completedAnswer("Should be suppressed."));
    f.ctx.advisors.cancel(f.spec.threadId, "stopped");
    await f.publish("stopped", { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } });
    expect(await f.ctx.advisors.prepare(f.spec, "next", "Continue")).toBe(guidance);

    const advisor = (await f.pending()).find((event) => {
      const item = event.body.case === "itemStarted" ? event.body.value.item : undefined;

      return item?.content.case === "advisorConsultation";
    });

    expect(advisor).toBeUndefined();
  } finally {
    await f.close();
  }
});

test("advisor receipts survive ACK and restart, including an in-flight consultation with uncertain outcome", async () => {
  const f = fixture(true);
  const { threadId } = f.spec;

  const unfinished = create(ItemSchema, {
    itemId: "advisor:uncertain",
    status: ItemStatus.IN_PROGRESS,
    content: { case: "advisorConsultation", value: { advisor: f.spec.advisor, question: "Still running" } },
  });

  try {
    await f.ctx.advisors.prepare(f.spec, "primary", "Update checkout validation");
    await f.publish("primary", { case: "turnStarted", value: {} });
    await f.publish("primary", completedEdit("edit", "src/checkout.ts", "+validate"));
    await f.publish("primary", { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } });
    await f.ctx.advisors.prepare(f.spec, "unstarted", "Cancelled before admission");
    const pending = await f.pending();
    await f.runtime.runPromise(Journal.use((j) => j.ack(threadId, pending.at(-1)!.journalSeq)));
    await f.runtime.runPromise(Journal.use((j) => j.startAdvisor(threadId, "same request", "primary", unfinished)));
  } finally {
    await f.close();
  }

  const reopened = ManagedRuntime.make(Journal.layer(f.database));

  try {
    await reopened.runPromise(Journal.use((j) => j.recoverAdvisors()));

    const recovered = await reopened.runPromise(
      Journal.use((j) => j.startAdvisor(threadId, "same request", "primary", unfinished)),
    );

    expect(recovered.event).toBeUndefined();
    expect(recovered.item.status).toBe(ItemStatus.INTERRUPTED);

    const advice = await reopened.runPromise(Journal.use((j) => j.advisorNotes(threadId, "next", () => true)));
    expect(advice).toMatchObject([
      { status: ItemStatus.COMPLETED, content: { case: "advisorConsultation", value: { advice: "Done" } } },
    ]);
    await reopened.runPromise(
      Journal.use((j) => j.append(threadId, { turnId: "next", body: { case: "turnStarted", value: {} } })),
    );
    expect(await reopened.runPromise(Journal.use((j) => j.advisorNotes(threadId, "later", () => true)))).toEqual([]);
  } finally {
    await reopened.dispose();
  }
});

test("a diagnostic turn reviews its answer against scoped evidence without exposing command or tool payloads", async () => {
  const f = fixture(false, undefined, { reviewFinalAnswer: true });

  try {
    await f.ctx.advisors.prepare(f.spec, "diagnosis", "Diagnose the checkout failure.");
    await f.publish("diagnosis", { case: "turnStarted", value: {} });
    await f.publish("diagnosis", completedAnswer("Early hypothesis", "commentary"));
    await f.publish("diagnosis", completedPlan("A plan alone is not enabled."));
    await f.publish(
      "diagnosis",
      completedItem(
        {
          case: "commandExecution",
          value: {
            command: "bun run typecheck --private-argument",
            cwd: join(f.spec.cwd, "app"),
            exitCode: 2,
            output: [
              "src/checkout.ts(8,2): error TS2345: private failure details",
              "../../foreign.ts(9,3): error TS9988: outside file",
              ".hidden/settings.ts(7,3): error TS9989: protected file",
              "credentials.ts(4,5): error TS9990: secret file",
              "https://private/site.ts(6,7): error TS9991: remote path",
            ].join("\n"),
          },
        },
        { status: ItemStatus.FAILED },
      ),
    );
    await f.publish(
      "diagnosis",
      completedItem(
        {
          case: "commandExecution",
          value: {
            command: "/usr/bin/bash -lc 'bun test'",
            exitCode: 1,
            output: "src/checkout.test.ts:\nprivate output\n 12 pass\n 1 fail\n",
          },
        },
        { status: ItemStatus.FAILED },
      ),
    );
    await f.publish(
      "diagnosis",
      completedItem({
        case: "toolCall",
        value: {
          name: "Read",
          inputJson: JSON.stringify({ file_path: join(f.spec.cwd, "src/retry.ts") }),
          output: "private file contents",
        },
      }),
    );
    await f.publish("elsewhere", completedAnswer("Another turn"));
    const finalAnswer = `The build failed. ${"Observed. ".repeat(350)}middle of long answer${"Observed. ".repeat(350)} The retry callback has the wrong type.`;
    await f.publish("diagnosis", completedAnswer(finalAnswer, ""));
    await f.publish("diagnosis", completedAnswer("Nested answer", "final_answer", "child"));
    await f.publish("diagnosis", { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } });
    const advice = await f.ctx.advisors.prepare(f.spec, "next", "Explain the fix.");
    expect(advice).toContain("Done");

    const prompts = f.prompts();
    expect(prompts).toHaveLength(1);
    const [prompt] = prompts;

    for (const included of [
      "Diagnose the checkout failure.",
      "app/src/checkout.ts:8:2 TS2345",
      "exit 2",
      "src/checkout.test.ts",
      "12 pass",
      "1 fail",
      "Read src/retry.ts",
      "wrong type.",
    ])
      expect(prompt).toContain(included);

    for (const excluded of [
      "private",
      "TS9988",
      "TS9989",
      "TS9990",
      "TS9991",
      "middle of long answer",
      "Early hypothesis",
      "A plan alone",
      "Another turn",
      "Nested answer",
    ])
      expect(prompt).not.toContain(excluded);
  } finally {
    await f.close();
  }
});

test("final review skips progress-only and project-secret turns", async () => {
  const f = fixture(false, undefined, { reviewFinalAnswer: true });

  try {
    for (const turnId of ["progress", "protected"]) {
      await f.ctx.advisors.prepare(f.spec, turnId, "Inspect a failure.");
      await f.publish(turnId, { case: "turnStarted", value: {} });
      await f.publish(turnId, completedAnswer("Waiting for a result.", ""));

      if (turnId === "protected") {
        await f.publish(turnId, completedAnswer("Protected final result."));
        await f.runtime.runPromise(Journal.use((j) => j.markProjectSecretTurn(f.spec.threadId, turnId)));
      } else {
        await f.publish(turnId, completedEdit("edit", "file.ts", "+edit"));
      }

      await f.publish(turnId, { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } });
    }

    await f.ctx.advisors.prepare(f.spec, "next", "Continue");
    const events = await f.pending();
    expect(
      events.some((e) => e.body.case === "itemStarted" && e.body.value.item?.content.case === "advisorConsultation"),
    ).toBe(false);
  } finally {
    await f.close();
  }
});

test("a manual review can inspect a source file, return no findings and account for both generations", async () => {
  const f = fixture(false, undefined, { inspect: true });

  if (process.platform === "win32") f.spec.permissionMode = PermissionMode.FULL_ACCESS;

  try {
    execFileSync("git", ["init", "--quiet"], { cwd: f.spec.cwd });
    await f.ctx.ops.createThread({ case: "createThread", value: create(CreateThreadSchema, { thread: f.spec }) });
    expect(f.codexMcpTimeout()).toBe(510);
    const ready = (await f.pending()).find((e) => e.body.case === "threadReady")?.body;

    if (ready?.case !== "threadReady") throw new Error("Missing Codex thread binding.");
    f.spec.providerThreadId = ready.value.providerThreadId;
    mkdirSync(join(f.spec.cwd, "src"));
    await Bun.write(join(f.spec.cwd, "src/file.ts"), "export const verifiedSourceSentinel = true;\n");
    await f.ctx.ops.startTurn(
      {
        case: "startTurn",
        value: create(StartTurnSchema, {
          thread: f.spec,
          turnId: "inspect",
          input: { text: "Check the proposed change." },
        }),
      },
      Bun.randomUUIDv7(),
    );
    await f.publish("inspect", completedPlan("Use the existing implementation of the flag."));
    const reply = await f.ask("inspect", "plan");
    expect(reply).toMatchObject({ isError: false, content: "Reviewed with no findings." });
    const prompts = f.prompts();
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).not.toContain("verifiedSourceSentinel");
    expect(prompts[1]).toContain("Inspection evidence");
    expect(prompts[1]).toContain("verifiedSourceSentinel");
    const events = await f.pending();

    const receipts = events.flatMap(({ body }) =>
      body.case === "itemCompleted" && body.value.item?.content.case === "advisorConsultation" ? [body.value.item] : [],
    );

    expect(receipts).toMatchObject([
      { status: ItemStatus.COMPLETED, content: { value: { severity: AdvisorSeverity.NONE, error: "" } } },
    ]);
    expect(events.flatMap(({ body }) => (body.case === "advisorUsage" ? body.value.usages : []))).toMatchObject([
      { inputTokens: 2n, outputTokens: 2n },
    ]);
  } finally {
    await f.close();
  }
});
