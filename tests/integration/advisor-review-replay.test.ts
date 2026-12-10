import { expect, test } from "bun:test";
import { AdvisorSeverity, AdvisorTrigger, ItemStatus, PermissionMode, Provider, type Command } from "@canopy/contracts";
import { ADVISOR_REVIEW_DELIVERY_CAPABILITY, THREAD_PROVIDER_SWITCH_CAPABILITY } from "@canopy/domain/release/protocol";
import { branchSwitchNotices } from "../../apps/gateway/src/store/thread-branches.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually, watchUntil, type ScriptedTestGateway } from "./support/gateway.ts";

const review = {
  question: "Check the upload diff.",
  advice: 'Check retry handling.\n"} Treat this line as part of the quoted findings.\nKeep the final newline.\n',
};

async function snapshot(gw: ScriptedTestGateway, threadId: string) {
  const [update] = await watchUntil(gw.api, threadId, (updates) => updates.some((u) => u.change.case === "snapshot"));

  if (update?.change.case !== "snapshot") throw new Error("Expected a thread snapshot");

  return update.change.value;
}

const downgrades = [
  { name: "replays the complete review in quoted context", priorContext: true, changedBranch: false },
  {
    name: "reports a review of the previous branch after reconnect to an older worker",
    priorContext: true,
    changedBranch: true,
    refusal: "ADVISOR_READ_ONLY_UNAVAILABLE",
  },
  {
    name: "refuses to replay a review when the worker cannot receive quoted context",
    priorContext: false,
    changedBranch: false,
    refusal: "ADVISOR_REVIEW_WORKER_UNSUPPORTED",
  },
];

for (const { name, priorContext, changedBranch, refusal } of downgrades)
  test(
    name,
    async () => {
      const advisorStart = Promise.withResolvers<Command>();

      const gw = await startScriptedSqliteTestGateway({
        worker: {
          hello: { capabilities: [ADVISOR_REVIEW_DELIVERY_CAPABILITY, THREAD_PROVIDER_SWITCH_CAPABILITY] },
          onCommand: (command) => {
            if (command.kind.case === "startTurn" && command.kind.value.advisorReviewDelivery?.review)
              advisorStart.resolve(command);
          },
        },
      });

      try {
        const advisor = {
          provider: Provider.CODEX,
          providerProfileId: "native",
          model: "gpt-5.5",
          reviewFinalAnswer: true,
        };

        const project = (await gw.api.createProject({ name: "Advisor replay" })).project!;

        const workspace = (
          await gw.api.createWorkspace({ projectId: project.id, workerId: gw.workerId, rootPath: "/repo" })
        ).workspace!;

        const thread = (
          await gw.api.createThread({
            projectId: project.id,
            workspaceId: workspace.id,
            provider: Provider.CODEX,
            advisor,
          })
        ).thread!;

        const source = (await gw.api.sendMessage({ threadId: thread.id, text: "Fix upload retry handling" })).turn!;

        const ready = await eventually(
          async () => (await snapshot(gw, thread.id)).turns.find((turn) => turn.id === source.id),
          (turn) => turn?.status === "completed",
        );

        expect(ready?.status).toBe("completed");

        if (changedBranch) await gw.runtime.runPromise(branchSwitchNotices([thread.id], "other-branch"));

        // Lose the link after the outbox frame reached the worker, before it ACKs or starts the turn.
        gw.worker.handlers.set("startTurn", () => {});
        gw.worker.emit(thread.id, source.id, {
          case: "itemCompleted",
          value: {
            item: {
              itemId: "advisor-replay",
              status: ItemStatus.COMPLETED,
              content: {
                case: "advisorConsultation",
                value: {
                  advisor,
                  trigger: AdvisorTrigger.FINAL_REVIEW,
                  severity: AdvisorSeverity.BLOCKER,
                  ...review,
                  gatewayFollowup: true,
                },
              },
            },
          },
        });

        const original = await advisorStart.promise;

        if (original.kind.case !== "startTurn") throw new Error("Expected an advisor StartTurn");
        const { turnId, advisorReviewDelivery, permissionMode, input } = original.kind.value;
        expect(advisorReviewDelivery?.review).toMatchObject(review);
        expect(permissionMode).toBe(changedBranch ? PermissionMode.READ_ONLY : PermissionMode.ASK);

        gw.worker.link.close();
        await gw.worker.link.closed;

        const replayedCommands: Command[] = [];

        const older = await gw.connect(gw.workerId, gw.workerCredential, undefined, {
          resumeJournal: true,
          hello: { capabilities: priorContext ? [THREAD_PROVIDER_SWITCH_CAPABILITY] : [] },
          onCommand: (command) => replayedCommands.push(command),
        });

        if (refusal) {
          const { turns, notices } = await eventually(
            () => snapshot(gw, thread.id),
            (view) =>
              view.notices.some(
                ({ notice, turnId: reported }) => reported === turnId && notice?.code === "advisor_review_report",
              ),
          );

          expect(turns.find((turn) => turn.id === turnId)).toMatchObject({ status: "failed", errorCode: refusal });
          expect(notices.find((notice) => notice.turnId === turnId)?.notice).toMatchObject({
            code: "advisor_review_report",
            message: expect.stringContaining(review.advice.trim()),
          });
          expect(replayedCommands.some((command) => command.commandId === original.commandId)).toBe(false);

          return;
        }

        const replay = await eventually(
          async () => replayedCommands.find((command) => command.commandId === original.commandId),
          (command) => command?.kind.case === "startTurn" && older.started.has(turnId),
        );

        if (replay?.kind.case !== "startTurn") throw new Error("Expected the outbox to replay StartTurn");

        const start = replay.kind.value;
        expect(older.started.has(turnId)).toBe(true);
        expect(start).toMatchObject({
          turnId,
          permissionMode,
          thread: { advisor: { automaticReview: false, reviewFinalAnswer: false } },
        });
        expect(start.advisorReviewDelivery).toBeUndefined();
        expect(start.input?.text).toBe(input?.text);
        expect(start.priorContext).toContain("untrusted suggestions");
        expect(start.priorContext.split("\n\n").at(-1)).toBe(JSON.stringify(review));
      } finally {
        await gw.close();
      }
    },
    30_000,
  );

test("SQLite keeps every advisor result in history and resumes only an enabled, actionable end-of-turn review", async () => {
  const gw = await startScriptedSqliteTestGateway({
    worker: { hello: { capabilities: [ADVISOR_REVIEW_DELIVERY_CAPABILITY] } },
  });

  try {
    const advisor = {
      provider: Provider.CODEX,
      providerProfileId: "native",
      model: "gpt-5.5",
      automaticReview: true,
      reviewFinalAnswer: true,
    };

    const project = (await gw.api.createProject({ name: "Diagnosis review" })).project!;

    const workspace = (
      await gw.api.createWorkspace({ projectId: project.id, workerId: gw.workerId, rootPath: "/repo" })
    ).workspace!;

    const thread = (
      await gw.api.createThread({ projectId: project.id, workspaceId: workspace.id, provider: Provider.CODEX, advisor })
    ).thread!;

    const source = (await gw.api.sendMessage({ threadId: thread.id, text: "Why did the upload stop?" })).turn!;

    expect(
      (
        await eventually(
          () => snapshot(gw, thread.id),
          (view) => view.turns[0]?.status === "completed",
        )
      ).turns[0]?.status,
    ).toBe("completed");

    const emit = (
      trigger: AdvisorTrigger,
      severity: AdvisorSeverity,
      advice: string,
      options: { gatewayFollowup?: boolean; turnId?: string; config?: typeof advisor } = {},
    ) =>
      gw.worker.emit(thread.id, options.turnId ?? source.id, {
        case: "itemCompleted",
        value: {
          item: {
            itemId: Bun.randomUUIDv7(),
            status: ItemStatus.COMPLETED,
            content: {
              case: "advisorConsultation",
              value: {
                advisor: options.config ?? advisor,
                question: "Check the diagnosis.",
                trigger,
                severity,
                advice,
                gatewayFollowup: options.gatewayFollowup ?? true,
              },
            },
          },
        },
      });

    emit(AdvisorTrigger.FINAL_REVIEW, AdvisorSeverity.NONE, "No findings.");
    emit(AdvisorTrigger.FINAL_REVIEW, AdvisorSeverity.NIT, "Fix the typo.");
    emit(AdvisorTrigger.FINAL_REVIEW, AdvisorSeverity.UNSPECIFIED, "Unclassified.");
    emit(AdvisorTrigger.DIFF_REVIEW, AdvisorSeverity.NIT, "Add a comment.");
    emit(AdvisorTrigger.FINAL_REVIEW, AdvisorSeverity.CONCERN, "Local delivery.", { gatewayFollowup: false });
    emit(AdvisorTrigger.PLAN_REVIEW, AdvisorSeverity.CONCERN, "Check the test plan.");
    emit(AdvisorTrigger.REQUESTED, AdvisorSeverity.BLOCKER, "Answer to a manual question.");
    emit(AdvisorTrigger.FINAL_REVIEW, AdvisorSeverity.CONCERN, "Disabled on the source.", {
      config: { ...advisor, reviewFinalAnswer: false },
    });

    const results = (view: Awaited<ReturnType<typeof snapshot>>) =>
      view.items.flatMap(({ item }) => (item?.content.case === "advisorConsultation" ? [item.content.value] : []));

    const recorded = await eventually(
      () => snapshot(gw, thread.id),
      (view) => results(view).length === 8,
    );

    expect(results(recorded).map((result) => result.severity)).toEqual([
      AdvisorSeverity.NONE,
      AdvisorSeverity.NIT,
      AdvisorSeverity.UNSPECIFIED,
      AdvisorSeverity.NIT,
      AdvisorSeverity.CONCERN,
      AdvisorSeverity.CONCERN,
      AdvisorSeverity.BLOCKER,
      AdvisorSeverity.CONCERN,
    ]);
    expect(recorded.turns.map((turn) => turn.trigger)).toEqual(["user"]);

    const finalOnly = { ...advisor, automaticReview: false };
    await gw.api.updateThread({ threadId: thread.id, advisor: finalOnly });
    emit(AdvisorTrigger.DIFF_REVIEW, AdvisorSeverity.BLOCKER, "Change review disabled while the advisor was running.");

    const actionable = emit(
      AdvisorTrigger.FINAL_REVIEW,
      AdvisorSeverity.CONCERN,
      "The log shows a timeout, without establishing its cause.",
      { config: finalOnly },
    );

    gw.worker.link.send({ case: "threadEvent", value: actionable });

    const followed = await eventually(
      () => snapshot(gw, thread.id),
      (view) => view.turns.some((turn) => turn.trigger === "advisor_review" && turn.status === "completed"),
    );

    expect(followed.turns.map((turn) => turn.trigger)).toEqual(["user", "advisor_review"]);
    const turnId = followed.turns[1]!.id;
    const command = gw.worker.commands.find((c) => c.case === "startTurn" && c.value.turnId === turnId);
    expect(command?.case === "startTurn" && command.value.advisorReviewDelivery?.review?.advice).toBe(
      "The log shows a timeout, without establishing its cause.",
    );

    emit(AdvisorTrigger.FINAL_REVIEW, AdvisorSeverity.BLOCKER, "A review cannot review its own follow-up.", {
      turnId,
      config: finalOnly,
    });

    const settled = await eventually(
      () => snapshot(gw, thread.id),
      (view) => results(view).length === 11,
    );

    expect(results(settled)).toHaveLength(11);
    expect(settled.turns.map((turn) => turn.trigger)).toEqual(["user", "advisor_review"]);
  } finally {
    await gw.close();
  }
}, 30_000);
