import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { create } from "@bufbuild/protobuf";
import {
  AdvisorTrigger,
  AgentToolCallSchema,
  DeviceLogin,
  ItemSchema,
  ItemStatus,
  Provider,
  ProviderProfileKind,
  ThreadSpecSchema,
  TurnOutcome,
  WorkerConfigSchema,
  type ThreadSpec,
  ui,
} from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { ManagedRuntime } from "effect";
import { applyWorkerConfig } from "../config/remote.ts";
import { Journal, type ThreadEventInit } from "../journal/index.ts";
import { ASK_ADVISOR } from "../providers/advisor-tool.ts";
import { HostContext } from "./host-context.ts";
import { HostState } from "./host-state.ts";

const temp = tempDirs();

function fixture(automaticReview: boolean) {
  const dataDir = realpathSync(temp("canopy-advisor-"));
  const cwd = join(dataDir, "work");
  mkdirSync(cwd);
  const trace = join(dataDir, "trace.jsonl");
  const executable = resolve(import.meta.dir, "../providers/fixtures/service-tiers.ts");
  const database = join(dataDir, "journal.db");
  const runtime = ManagedRuntime.make(Journal.layer(database));
  const state = new HostState({ runtime, dataDir, clientVersion: "test" });
  const ctx = new HostContext(state, { applyConfig: async () => ({}), sendPreviews: () => {} });

  const applied = applyWorkerConfig(
    create(WorkerConfigSchema, {
      version: 1n,
      claude: { enabled: true, executablePath: executable, deviceLogin: DeviceLogin.NONE },
      profiles: [
        {
          id: "review-instance",
          kind: ProviderProfileKind.NATIVE,
          providers: [Provider.CLAUDE],
          env: [
            { name: "TIER_TRACE", value: trace },
            { name: "TIER_TRACE_PROMPT", value: "1" },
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
    advisor: { provider: Provider.CLAUDE, providerProfileId: "review-instance", model: "fixture", automaticReview },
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
    prompts: () =>
      readFileSync(trace, "utf8")
        .split("\n")
        .filter((line) => line.includes('"method":"prompt"')),
    close: async () => {
      await ctx.advisors.close();
      state.secrets.close();
      await runtime.dispose();
    },
  };
}

const completedPlan = (text: string): NonNullable<ThreadEventInit["body"]> => ({
  case: "itemCompleted",
  value: { item: { itemId: "plan", status: ItemStatus.COMPLETED, content: { case: "plan", value: { text } } } },
});

const completedEdit = (itemId: string, path: string, diff: string): NonNullable<ThreadEventInit["body"]> => ({
  case: "itemCompleted",
  value: {
    item: {
      itemId,
      status: ItemStatus.COMPLETED,
      content: { case: "fileChange", value: { changes: [{ path, kind: "update", diff }] } },
    },
  },
});

test("a primary agent can review tracked edit evidence with automatic review off, with one inference for retries", async () => {
  const f = fixture(false);
  f.spec.provider = Provider.CLAUDE;
  f.spec.agentToolPolicy = create(ui.ProjectAgentToolPolicySchema, { disallowedTools: ["Bash"] });

  try {
    await f.ctx.advisors.prepare(f.spec, "primary", "Replace checkout validation");
    await f.publish("primary", { case: "turnStarted", value: {} });
    await f.publish("primary", completedEdit("edit", "src/checkout.ts", "-old\n+validate"));
    const [first, duplicate] = await Promise.all([f.ask("primary", "changes"), f.ask("primary", "changes")]);
    expect(first).toMatchObject({ isError: false, content: "Done" });
    expect(duplicate.content).toBe(first.content);
    const prompts = f.prompts();
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("src/checkout.ts");
    expect(prompts[0]).toContain("+validate");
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
    await f.ctx.advisors.prepare(f.spec, "primary", "Update checkout validation");
    await f.publish("primary", { case: "turnStarted", value: {} });
    await f.publish("other", completedEdit("foreign", "src/dashboard.ts", "+Other task"));
    await f.publish("primary", completedEdit("edit", "src/checkout.ts", "+validate"));
    await f.publish("primary", completedEdit("outside", "../outside.ts", "+Outside task"));
    await f.publish("primary", completedPlan("Obsolete plan"));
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

test("a stopped turn does not start a changes review even if completion overtakes the interrupt", async () => {
  const f = fixture(true);

  try {
    await f.ctx.advisors.prepare(f.spec, "stopped", "Update checkout validation");
    await f.publish("stopped", { case: "turnStarted", value: {} });
    await f.publish("stopped", completedEdit("edit", "src/checkout.ts", "+validate"));
    f.ctx.advisors.cancel(f.spec.threadId, "stopped");
    await f.publish("stopped", { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } });
    expect(await f.ctx.advisors.prepare(f.spec, "next", "Continue")).toBe("");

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
