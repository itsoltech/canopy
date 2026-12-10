import { expect, test } from "bun:test";
import { create, type JsonValue, type MessageInitShape } from "@bufbuild/protobuf";
import {
  AdvisorConfigSchema,
  AdvisorTrigger,
  ItemStatus,
  PermissionMode,
  Provider,
  TurnOutcome,
  UsageScope,
  ui,
  computerLink as link,
} from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { ADVISOR_REVIEW_DELIVERY_CAPABILITY } from "@canopy/domain/release/protocol";
import { SANDBOX_PROFILES_CAPABILITY } from "@canopy/domain/sandbox-profiles";
import { SqlClient } from "effect/sql";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { exportUsageBuckets } from "../../apps/gateway/src/usage/export.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually, failure, startTestGateway, watchUntil, type TestGateway } from "./support/gateway.ts";

async function advisorPlacement(gw: TestGateway, name: string) {
  const project = (await gw.api.createProject({ name })).project!;

  const workspace = (await gw.api.createWorkspace({ projectId: project.id, workerId: gw.workerId, rootPath: "/repo" }))
    .workspace!;

  return { projectId: project.id, workspaceId: workspace.id };
}

async function advisorSnapshot(gw: TestGateway, threadId: string) {
  const [update] = await watchUntil(gw.api, threadId, (updates) => updates.some((u) => u.change.case === "snapshot"));

  if (update?.change.case !== "snapshot") throw new Error("Expected a thread snapshot");

  return update.change.value;
}

function replaceStoredAdvice(gw: TestGateway, threadId: string, itemId: string, advice: JsonValue) {
  return gw.runtime.runPromise(
    SqlClient.SqlClient.use(
      (
        sql,
      ) => sql`UPDATE thread_items SET content=jsonb_set(content,'{advisorConsultation,advice}',${JSON.stringify(advice)}::jsonb)
        WHERE thread_id=${threadId}::uuid AND item_id=${itemId}`,
    ),
  );
}

const followupScenarios = [
  { name: "a late diff review is delivered exactly once and cannot edit after the user withdraws the source task" },
  { name: "an already queued review with only an item id is restored from gateway history", legacy: true },
  {
    name: "a legacy review is visible when the thread's sandbox profile cannot run in Read only",
    legacy: true,
    sandbox: true,
  },
  { name: "a malformed historical review fails once and releases the queue", legacy: true, damaged: { invalid: true } },
  { name: "a blank historical review fails once and releases the queue", legacy: true, damaged: "  \n" },
  { name: "worker rejection publishes the full findings after the review is dispatched", reject: true },
  { name: "an invalid queued result is recovered when the historical item is valid", corruptInline: true },
  { name: "a harness failure after start publishes the unanswered review", end: "failed" },
  { name: "a worker restart during the follow-up publishes the unanswered review", end: "interrupted" },
];

for (const { name, legacy, sandbox, damaged, corruptInline, reject, end } of followupScenarios)
  test.skipIf(!dockerAvailable)(
    name,
    async () => {
      const capabilities = [
        "running_turns",
        ADVISOR_REVIEW_DELIVERY_CAPABILITY,
        ...(sandbox ? [SANDBOX_PROFILES_CAPABILITY] : []),
      ];

      const gw = await startTestGateway({ worker: { hello: { capabilities }, sandboxOffline: Boolean(sandbox) } });

      try {
        const advisor = create(AdvisorConfigSchema, {
          provider: Provider.CODEX,
          providerProfileId: "native",
          model: "gpt-5.5",
          automaticReview: true,
        });

        gw.worker.holdTurns = true;

        const profile = { id: Bun.randomUUIDv7(), name: "Offline", allowedDomains: [] };

        if (sandbox) {
          const { user } = await gw.api.getSettings({});
          await gw.api.updateUserSettings({ expectedVersion: user!.version, sandboxProfiles: { profiles: [profile] } });
        }

        const thread = (
          await gw.api.createThread({
            ...(await advisorPlacement(gw, "Advisor follow-up")),
            provider: Provider.CODEX,
            advisor,
            ...(sandbox && { permissionMode: PermissionMode.FULL_AUTO, sandboxProfileId: profile.id }),
          })
        ).thread!;

        const primary = (
          await gw.api.sendMessage({
            threadId: thread.id,
            text: "Verify upload handling",
            permissionMode: PermissionMode.FULL_AUTO,
          })
        ).turn!;

        await eventually(
          () => gw.api.getThread({ threadId: thread.id }),
          (result) => result.thread?.status === "running",
        );
        expect(gw.worker.turnModes.get(primary.id)?.turn).toBe(PermissionMode.FULL_AUTO);
        gw.worker.finish(thread.id, primary.id);
        await eventually(
          () => gw.api.getThread({ threadId: thread.id }),
          (result) => result.thread?.status === "idle",
        );

        const newer = (
          await gw.api.sendMessage({
            threadId: thread.id,
            text: "Cancel the upload task. Keep the current files unchanged.",
          })
        ).turn!;

        await eventually(
          () => advisorSnapshot(gw, thread.id),
          (snapshot) => snapshot.turns.some((turn) => turn.id === newer.id && turn.status === "running"),
        );

        const emitReview = (turnId: string, itemId: string) =>
          gw.worker.emit(thread.id, turnId, {
            case: "itemCompleted",
            value: {
              item: {
                itemId,
                status: ItemStatus.COMPLETED,
                content: {
                  case: "advisorConsultation",
                  value: {
                    advisor,
                    trigger: AdvisorTrigger.DIFF_REVIEW,
                    question: "upload.ts",
                    advice: "Check retries.",
                    gatewayFollowup: true,
                  },
                },
              },
            },
          });

        const reviewItemId = `advisor:${Bun.randomUUIDv7()}`;
        const review = emitReview(primary.id, reviewItemId);
        gw.worker.link.send({ case: "threadEvent", value: review });

        const queued = await eventually(
          () => advisorSnapshot(gw, thread.id),
          (snapshot) => snapshot.turns.some((turn) => turn.trigger === "advisor_review"),
        );

        const queuedReview = queued.turns.at(-1)!;
        expect(queuedReview).toMatchObject({ trigger: "advisor_review", status: "queued", dispatched: false });

        const shellFields = sandbox
          ? {}
          : { shellCommand: "echo should-not-run", shellInputId: "invalid-review-shell" };

        const [stored] = await gw.runtime.runPromise(
          SqlClient.SqlClient.use(
            (sql) => sql<{ inline: JsonValue | null; item_id: string }>`
              UPDATE turns SET input=(CASE WHEN ${Boolean(legacy)} THEN input-'advisorReview' ELSE input END)
                || ${JSON.stringify({
                  ...shellFields,
                  ...(corruptInline && { advisorReview: { advice: { invalid: true } } }),
                })}::jsonb
              WHERE id=${queuedReview.id}::uuid
              RETURNING input->'advisorReview' AS inline, input->>'advisorReviewItemId' AS item_id`,
          ),
        );

        expect(stored?.item_id).toBe(reviewItemId);
        expect(stored?.inline).toEqual(
          legacy
            ? null
            : corruptInline
              ? { advice: { invalid: true } }
              : { question: "upload.ts", advice: "Check retries." },
        );

        if (damaged !== undefined || (!legacy && !corruptInline))
          await replaceStoredAdvice(gw, thread.id, reviewItemId, damaged ?? { invalid: true });

        gw.worker.link.close();

        const restarted = await gw.connect(gw.workerId, gw.workerCredential, undefined, {
          resumeJournal: true,
          hello: { capabilities, runningTurns: [{ threadId: thread.id, turnId: newer.id }] },
          sandboxOffline: Boolean(sandbox),
        });

        restarted.holdTurns = true;

        if (reject)
          restarted.handlers.set("startTurn", (_value, reply) =>
            reply(false, { errorCode: "PROVIDER_UNAVAILABLE", errorMessage: "Profile unavailable" }),
          );
        restarted.finish(thread.id, newer.id);

        if (damaged !== undefined) {
          const saved = await eventually(
            () => advisorSnapshot(gw, thread.id),
            (snapshot) => snapshot.turns.some((turn) => turn.id === queuedReview.id && turn.status === "failed"),
          );

          expect(saved.turns.find((turn) => turn.id === queuedReview.id)).toMatchObject({
            status: "failed",
            errorCode: "ADVISOR_REVIEW_UNAVAILABLE",
          });
          const next = (await gw.api.sendMessage({ threadId: thread.id, text: "Continue with a new task" })).turn!;

          expect(
            await eventually(
              async () =>
                restarted.commands.some((command) => command.case === "startTurn" && command.value.turnId === next.id),
              Boolean,
            ),
          ).toBe(true);
          expect(
            restarted.commands.some(
              (command) => command.case === "startTurn" && command.value.turnId === queuedReview.id,
            ),
          ).toBe(false);

          return;
        }

        if (sandbox || reject) {
          const saved = await eventually(
            () => advisorSnapshot(gw, thread.id),
            (snapshot) => snapshot.notices.some(({ notice }) => notice?.code === "advisor_review_report"),
          );

          expect(saved.turns.find((turn) => turn.id === queuedReview.id)).toMatchObject({
            status: "failed",
            errorCode: reject ? "PROVIDER_UNAVAILABLE" : "ADVISOR_READ_ONLY_UNAVAILABLE",
          });
          expect(saved.notices).toContainEqual(
            expect.objectContaining({
              turnId: queuedReview.id,
              notice: expect.objectContaining({ message: expect.stringContaining("Check retries.") }),
            }),
          );
          expect(
            restarted.commands.some(
              (command) => command.case === "startTurn" && command.value.turnId === queuedReview.id,
            ),
          ).toBe(Boolean(reject));

          return;
        }

        const followup = await eventually(
          async () =>
            restarted.commands.find(
              (command) => command.case === "startTurn" && command.value.advisorReviewDelivery?.review,
            ),
          (command) => command !== undefined,
        );

        if (followup?.case !== "startTurn") throw new Error("Expected a review follow-up StartTurn");
        expect(followup.value).toMatchObject({
          advisorReviewDelivery: { review: { question: "upload.ts", advice: "Check retries." } },
          permissionMode: PermissionMode.READ_ONLY,
        });
        expect(followup.value.thread?.threadId).toBe(thread.id);
        expect(followup.value.input?.authorUserId).toBe("");
        expect(followup.value.input?.shellCommand).toBeUndefined();
        expect(followup.value.input?.shellInputId).toBe("");
        expect(followup.value.input?.text).toContain("This turn is for reporting only.");

        const [admission] = await gw.runtime.runPromise(
          SqlClient.SqlClient.use(
            (sql) => sql<{ report_only: boolean }>`
            SELECT input @> '{"advisorReportOnly":true}'::jsonb AS report_only FROM turns WHERE id=${queuedReview.id}::uuid`,
          ),
        );

        expect(admission?.report_only).toBe(true);

        if (!legacy) await replaceStoredAdvice(gw, thread.id, reviewItemId, "Check retries.");

        if (end) {
          expect(
            (
              await eventually(
                () => advisorSnapshot(gw, thread.id),
                (view) => view.turns.some((turn) => turn.id === queuedReview.id && turn.status === "running"),
              )
            ).turns.at(-1)?.status,
          ).toBe("running");

          if (end === "failed") {
            restarted.emit(thread.id, queuedReview.id, {
              case: "turnFinished",
              value: { outcome: TurnOutcome.FAILED },
            });
          } else {
            restarted.link.close();
            await restarted.link.closed;
            await gw.connect(gw.workerId, gw.workerCredential, undefined, {
              resumeJournal: true,
              hello: { capabilities },
            });
          }

          const view = await eventually(
            () => advisorSnapshot(gw, thread.id),
            (snapshot) => snapshot.turns.some((turn) => turn.id === queuedReview.id && turn.status === end),
          );

          expect(view.turns.at(-1)?.status).toBe(end);
          expect(
            view.notices.filter(
              ({ turnId, notice }) => turnId === queuedReview.id && notice?.code === "advisor_review_report",
            ),
          ).toEqual([
            expect.objectContaining({
              notice: expect.objectContaining({ message: expect.stringContaining("Check retries.") }),
            }),
          ]);

          return;
        }

        restarted.finish(thread.id, followup.value.turnId, "I verified retries.");

        const saved = await eventually(
          () => advisorSnapshot(gw, thread.id),
          (snapshot) => snapshot.turns.some((turn) => turn.id === followup.value.turnId && turn.status === "completed"),
        );

        expect(saved.notices.some(({ notice }) => notice?.code === "advisor_review_report")).toBe(false);
        expect(saved.turns.map((turn) => turn.trigger)).toEqual(["user", "user", "advisor_review"]);
        expect(saved.items).toContainEqual(
          expect.objectContaining({
            turnId: followup.value.turnId,
            item: expect.objectContaining({
              content: {
                case: "agentMessage",
                value: expect.objectContaining({ text: "I verified retries.", phase: "final_answer" }),
              },
            }),
          }),
        );
      } finally {
        await gw.close();
      }
    },
    60_000,
  );

test.skipIf(!dockerAvailable)(
  "personal advisor scope filters new thread snapshots while per-thread and project overrides win",
  async () => {
    const gw = await startTestGateway();

    const personal = create(AdvisorConfigSchema, {
      provider: Provider.CODEX,
      providerProfileId: "native",
      model: "gpt-5.5",
      automaticReview: true,
    });

    const custom = create(AdvisorConfigSchema, {
      provider: Provider.CODEX,
      providerProfileId: "native",
      model: "gpt-6.1-sol",
    });

    const off = create(AdvisorConfigSchema);

    try {
      const a = await advisorPlacement(gw, "Scope A");
      const b = await advisorPlacement(gw, "Scope B");

      const overview = await eventually(
        () => gw.api.getOverview({}),
        (view) => view.projects.some((project) => project.kind === "scratch" && project.workspaces.length > 0),
      );

      const scratch = overview.projects.find((project) => project.kind === "scratch")!;
      const noProject = { projectId: scratch.id, workspaceId: scratch.workspaces[0]!.id };
      let user = (await gw.api.getSettings({})).user!;

      const scope = async (selection?: MessageInitShape<typeof ui.AdvisorProjectsSchema>) => {
        const response = await gw.api.updateUserSettings({
          expectedVersion: user.version,
          threadDefaults: { advisor: personal, advisorProjects: selection },
        });

        user = response.settings!;
      };

      const start = async (
        placement: { projectId: string; workspaceId: string },
        extra: MessageInitShape<typeof ui.CreateThreadRequestSchema> = {},
      ) =>
        (await gw.api.createThread({ ...placement, provider: Provider.CODEX, title: "Advisor scope", ...extra }))
          .thread!;

      // The pre-scope wire shape still applies to existing and future placements.
      await scope();
      const original = await start(a, { initialMessage: "Fork source" });
      expect(original.advisor).toEqual(personal);
      expect((await start(b)).advisor).toEqual(personal);
      expect((await start(noProject)).advisor).toEqual(personal);

      await scope({ projectIds: [a.projectId] });
      const c = await advisorPlacement(gw, "Scope C");
      expect((await start(a)).advisor).toEqual(personal);
      const outside = await start(b);
      expect(outside.advisor).toEqual(off);
      expect((await start(c)).advisor).toEqual(off);
      expect((await start(noProject)).advisor).toEqual(off);
      expect((await start(c, { advisor: custom })).advisor).toEqual(custom);
      expect((await start(a, { advisor: {} })).advisor).toEqual(off);

      await scope({});
      expect((await gw.api.getSettings({})).user?.threadDefaults?.advisorProjects).toEqual(
        create(ui.AdvisorProjectsSchema),
      );
      expect((await start(a)).advisor).toEqual(off);
      expect((await start(noProject)).advisor).toEqual(off);

      await scope({ noProject: true });
      expect((await start(noProject)).advisor).toEqual(personal);
      expect((await start(a)).advisor).toEqual(off);
      await eventually(
        () => gw.api.getThread({ threadId: original.id }),
        (response) => response.thread?.lastTurnStatus === "completed",
      );
      const fork = await start(a, { parentThreadId: original.id, fork: true });
      expect(fork.advisor).toEqual(personal);

      await scope({ projectIds: [a.projectId] });
      expect(
        await failure(
          gw.api.updateProjectSettings({ projectId: a.projectId, threadDefaults: { advisorProjects: {} } }),
        ),
      ).toContain("advisor project scope");
      await gw.api.updateProjectSettings({ projectId: a.projectId, threadDefaults: { advisor: {} } });
      await gw.api.updateProjectSettings({ projectId: b.projectId, threadDefaults: { advisor: custom } });
      expect((await start(a)).advisor).toEqual(off);
      expect((await start(b)).advisor).toEqual(custom);

      await scope();
      const stored = (await gw.api.getSettings({})).user?.threadDefaults;
      expect(stored?.advisorProjects).toBeUndefined();
      expect((await start(c)).advisor).toEqual(personal);
      expect((await start(noProject)).advisor).toEqual(personal);
      expect((await gw.api.getThread({ threadId: original.id })).thread?.advisor).toEqual(personal);
      expect((await gw.api.getThread({ threadId: outside.id })).thread?.advisor).toEqual(off);
    } finally {
      await gw.close();
    }
  },
  60_000,
);

test.skipIf(!dockerAvailable)(
  "advisor settings resolve at creation and survive every thread read and the WorkerLink",
  async () => {
    const gw = await startTestGateway();

    const selected = create(AdvisorConfigSchema, {
      provider: Provider.CODEX,
      providerProfileId: "native",
      model: "gpt-5.5",
      effort: "high",
      reviewFinalAnswer: true,
    });

    try {
      const project = (await gw.api.createProject({ name: "Advisor configuration" })).project!;

      const workspace = (
        await gw.api.createWorkspace({ projectId: project.id, workerId: gw.workerId, rootPath: "/repo" })
      ).workspace!;

      const input = { projectId: project.id, workspaceId: workspace.id, provider: Provider.CODEX };
      const user = (await gw.api.getSettings({})).user!;
      await gw.api.updateUserSettings({ expectedVersion: user.version, threadDefaults: { advisor: selected } });

      const inherited = (await gw.api.createThread({ ...input, title: "Inherited", initialMessage: "Source turn" }))
        .thread!;

      expect(inherited.advisor).toEqual(selected);
      await gw.api.updateProjectSettings({
        projectId: project.id,
        expectedVersion: 0n,
        threadDefaults: { advisor: {} },
      });
      const disabled = (await gw.api.createThread({ ...input, title: "Project off" })).thread!;
      expect(disabled.advisor).toEqual(create(AdvisorConfigSchema));

      expect(
        await failure(gw.api.updateThread({ threadId: disabled.id, advisor: { ...selected, effort: "xhigh" } })),
      ).toContain("supports the reasoning efforts low, medium, high");
      await gw.api.updateThread({ threadId: disabled.id, advisor: selected });
      await gw.api.updateThread({ threadId: disabled.id, title: "Renamed" });
      expect((await gw.api.getThread({ threadId: disabled.id })).thread?.advisor).toEqual(selected);
      expect((await gw.api.listThreads({})).threads.find(({ id }) => id === disabled.id)?.advisor).toEqual(selected);

      const controller = new AbortController();
      let overviewChecked = false;

      try {
        for await (const { change } of gw.api.watchOverview(
          { includeSnapshot: true },
          { signal: controller.signal, timeoutMs: 3000 },
        )) {
          if (change.case !== "mobileSnapshot") continue;
          overviewChecked = true;
          expect(change.value.threads.find(({ id }) => id === disabled.id)?.advisor).toEqual(selected);
          break;
        }
      } finally {
        controller.abort();
      }

      expect(overviewChecked).toBe(true);

      await gw.api.sendMessage({ threadId: disabled.id, text: "Start with the selected advisor." });

      const command = await eventually(
        async () =>
          gw.worker.commands.find((item) => item.case === "startTurn" && item.value.thread?.threadId === disabled.id),
        Boolean,
      );

      expect(command?.case === "startTurn" && command.value.thread?.advisor).toEqual(selected);

      await eventually(
        () => gw.api.getThread({ threadId: inherited.id }),
        (response) => response.thread?.lastTurnStatus === "completed",
      );

      const fork = (await gw.api.createThread({ ...input, parentThreadId: inherited.id, fork: true, title: "Fork" }))
        .thread!;

      expect(fork.advisor).toEqual(selected);
      await gw.api.updateThread({ threadId: disabled.id, advisor: {} });
      expect((await gw.api.getThread({ threadId: disabled.id })).thread?.advisor).toEqual(create(AdvisorConfigSchema));
    } finally {
      await gw.close();
    }
  },
  60_000,
);

test.skipIf(!dockerAvailable)(
  "shared new-thread drafts preserve advisor selection, explicit Off and inherited default separately",
  async () => {
    const gw = await startTestGateway();

    const draft = create(ui.ComposerDraftSchema, {
      id: Bun.randomUUIDv7(),
      deviceId: "desktop",
      deviceName: "Desktop",
      target: {},
      content: {
        text: "Implement this change",
        clientRequestId: Bun.randomUUIDv7(),
        advisor: { provider: Provider.CODEX, providerProfileId: "native", model: "gpt-5.5", effort: "high" },
      },
    });

    try {
      const sync = async (expectedRevision: bigint) => {
        const saved = await gw.api.saveComposerDraft({ draft, expectedRevision, mutationId: Bun.randomUUIDv7() });
        const { drafts } = await gw.api.listComposerDrafts({ deviceId: "phone" });

        expect(drafts.find(({ id }) => id === draft.id)?.content?.advisor).toEqual(draft.content?.advisor);

        return saved.revision;
      };

      const selected = await sync(0n);
      draft.content!.advisor = create(AdvisorConfigSchema);
      const off = await sync(selected);
      draft.content!.advisor = undefined;
      await sync(off);
    } finally {
      await gw.close();
    }
  },
  60_000,
);

test("advisor usage is attributed separately even when the primary turn uses the same model", async () => {
  const gw = await startScriptedSqliteTestGateway();

  try {
    gw.worker.holdTurns = true;
    const project = (await gw.api.createProject({ name: "Advisor usage" })).project!;

    const workspace = (
      await gw.api.createWorkspace({ projectId: project.id, workerId: gw.workerId, rootPath: "/repo" })
    ).workspace!;

    const thread = (
      await gw.api.createThread({
        projectId: project.id,
        workspaceId: workspace.id,
        provider: Provider.CODEX,
        initialMessage: "Wait",
      })
    ).thread!;

    const running = await eventually(
      () => gw.api.getThread({ threadId: thread.id }),
      (response) => response.thread?.status === "running",
    );

    const command = gw.worker.commands.find(
      (item) => item.case === "startTurn" && item.value.thread?.threadId === running.thread?.id,
    );

    if (command?.case !== "startTurn") throw new Error("Expected the primary turn on the worker");
    const { turnId } = command.value;

    const usage = {
      advisor: { provider: Provider.CODEX, providerProfileId: "native", model: "usage-fixture" },
      consultationId: `advisor:${Bun.randomUUIDv7()}`,
      usages: [
        { scope: UsageScope.TURN, model: "usage-fixture", inputTokens: 29n, outputTokens: 11n, reportedCostUsd: 0.125 },
      ],
    };

    gw.worker.emit(thread.id, turnId, { case: "advisorUsage", value: usage });
    gw.worker.emit(thread.id, turnId, { case: "advisorUsage", value: usage });
    gw.worker.emit(thread.id, turnId, {
      case: "turnFinished",
      value: {
        outcome: TurnOutcome.COMPLETED,
        usage: {
          scope: UsageScope.TURN,
          model: "usage-fixture",
          inputTokens: 13n,
          outputTokens: 5n,
          reportedCostUsd: 0.25,
        },
      },
    });

    await eventually(
      () => gw.api.getThread({ threadId: thread.id }),
      (response) => response.thread?.lastTurnStatus === "completed",
    );
    const advisor = await gw.api.getUsageStats({ days: 7, activityKind: "advisor" });
    const primary = await gw.api.getUsageStats({ days: 7, activityKind: "thread" });
    const all = await gw.api.getUsageStats({ days: 7 });
    const advisorTotals = { reports: 1n, inputTokens: 29n, outputTokens: 11n, effectiveCostUsd: 0.125 };

    expect(all.activities).toContainEqual(
      expect.objectContaining({ key: "advisor", totals: expect.objectContaining(advisorTotals) }),
    );
    expect(all.totals).toMatchObject({ reports: 2n, inputTokens: 42n, outputTokens: 16n, effectiveCostUsd: 0.375 });
    expect(advisor.totals).toMatchObject(advisorTotals);
    expect(primary.totals).toMatchObject({ reports: 1n, inputTokens: 13n, outputTokens: 5n, effectiveCostUsd: 0.25 });

    const store = new ComputerStore(gw.runtime, gw.userId, gw.secretsKey);
    const legacy = await exportUsageBuckets(store, create(link.UsageBucketsRequestSchema));

    const split = await exportUsageBuckets(
      store,
      create(link.UsageBucketsRequestSchema, { splitAdvisorActivity: true }),
    );

    expect(split.buckets).toMatchObject([
      {
        activities: [
          { key: "advisor", totals: advisorTotals },
          { key: "thread", totals: { inputTokens: 13n } },
        ],
      },
    ]);
    expect(legacy.buckets).toMatchObject([
      {
        activities: [
          {
            key: "thread",
            workers: [{ workerId: gw.workerId, totals: { inputTokens: 42n, effectiveCostUsd: 0.375 } }],
          },
        ],
      },
    ]);
    expect(legacy.buckets[0]?.totals).toEqual(split.buckets[0]?.totals);
  } finally {
    await gw.close();
  }
}, 60_000);
