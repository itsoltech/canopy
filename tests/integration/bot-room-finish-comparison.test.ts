import { expect, test } from "bun:test";
import { finishProjectCheck } from "../../apps/worker/src/git/finish-project-check.ts";
import { Provider } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { SqlClient } from "effect/sql";
import { finishGateway, holdCheck } from "./fixtures/bot-room-finish.ts";
import { eventually } from "./support/gateway.ts";
import { commit, git } from "./support/worktrees.ts";

const directory = tempDirs();

test("the same omitted package validation yields a finding, a caveat or one executed failing check", async () => {
  const gw = await finishGateway();
  const repo = directory("canopy-finish-policy-checkout-");

  try {
    git(repo, "init", "-q", "-b", "main");

    const invalidPackage = '{"name": "example", "version": }';
    const current = commit(repo, "package.json", invalidPackage);
    expect(() => JSON.parse(git(repo, "show", current + ":package.json"))).toThrow();

    const request = `Validate package.json at ${current}.`;
    const partial = "I will validate the package file.";

    const assessment = {
      generatedText: JSON.stringify({
        verdict: "continue",
        requirement: request,
        gap: "The package file was not checked.",
        evidenceIds: ["requested-package-json"],
        suggestedAction: "complete_step",
      }),
    };

    const projectId = (await gw.api.createProject({ name: "Revision comparison" })).project!.id;

    const workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: repo })).workspace!
      .id;

    const scope = { target: { case: "projectId" as const, value: projectId } };
    const reads: string[] = [];
    gw.worker.handlers.set("readGitPrContext", async (cmd, reply, id) => {
      if (!id?.startsWith("finish-head/") || !("finishCheck" in cmd) || cmd.repoPath !== repo) {
        reply(false);

        return;
      }

      reads.push(cmd.repoPath);
      reply(true, { gitPrContext: await finishProjectCheck(cmd) });
    });
    gw.worker.holdTurns = true;

    for (const mode of ["findings", "correct", "continue"]) {
      await gw.api.updateBotFinishPolicy({ scope, mode });

      const thread = (
        await gw.api.createThread({
          projectId,
          workspaceId,
          provider: Provider.CODEX,
          model: "gpt-6.1-sol",
          title: "Release",
        })
      ).thread!;

      const waitCheck = holdCheck(gw);
      const turn = (await gw.api.sendMessage({ threadId: thread.id, text: request, model: "gpt-6.1-sol" })).turn!;
      expect(await eventually(async () => gw.worker.started.has(turn.id), Boolean)).toBe(true);
      gw.worker.finish(thread.id, turn.id, partial);
      const check = await waitCheck(partial);
      expect(check.prompt).toContain(request);
      expect(check.prompt).not.toContain(invalidPackage);
      check.reply(true, assessment);

      const result = await eventually(
        () => gw.api.listBotFinishFindings({ scope }),
        (r) => r.findings.some((f) => f.sourceId === turn.id),
      );

      expect(result.findings.filter((f) => f.sourceId === turn.id).map((f) => f.requirement)).toEqual([request]);

      const notices = await gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql<{ text: string }>`
        SELECT payload->'notice'->>'message' AS text FROM thread_events WHERE turn_id=${turn.id}
        AND payload->'notice'->>'code'='finish_check'`,
        ),
      );

      expect(reads.length).toBe(mode === "continue" ? 1 : 0);

      if (mode === "findings") expect(notices.map((n) => n.text)).toEqual(["The package file was not checked."]);
      else {
        expect(notices).toHaveLength(1);

        if (mode === "correct") {
          expect(notices[0]!.text).toMatch(/unconfirmed|not (?:yet )?(?:verified|confirmed)/i);
          expect(notices[0]!.text).not.toContain("validation failed");
        } else {
          expect(notices[0]!.text).toContain(current);
          expect(notices[0]!.text).toMatch(/package\.json validation failed/i);
        }
      }
    }
  } finally {
    await gw.close();
  }
}, 55_000);
