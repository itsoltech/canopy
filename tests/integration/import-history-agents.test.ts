import { expect, spyOn, test } from "bun:test";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { toJsonString } from "@bufbuild/protobuf";
import { Provider, ProviderProfileKind, ui } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { tempDir } from "@canopy/testing";
import { eventually, failure } from "./support/gateway.ts";
import { importFixture } from "./support/imports.ts";

const canary = "xai-CANARYcanaryCANARYcanaryCANARYcanary12";

function transcript(path: string, entries: readonly object[]) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
}

function histories(home: string, id: string = crypto.randomUUID()) {
  for (const [cli, homeName, directory] of [
    ["pi", "pi", "project"],
    ["oh-my-pi", "omp", "other"],
  ] as const) {
    transcript(join(home, `.${homeName}`, "agent", "sessions", `${id}.jsonl`), [
      { type: "session", id, cwd: join(home, directory), version: 3 },
      { type: "message", id: "u", parentId: null, message: { role: "user", content: `${cli} prompt ${canary}` } },
      {
        type: "message",
        id: "a",
        parentId: "u",
        message: { role: "assistant", content: [{ type: "text", text: `${cli} reply` }] },
      },
    ]);
  }

  const agy = join(
    home,
    ".gemini",
    "antigravity-cli",
    "brain",
    id,
    ".system_generated",
    "logs",
    "transcript_full.jsonl",
  );

  transcript(agy, [
    {
      type: "USER_INPUT",
      source: "USER_EXPLICIT",
      step_index: 0,
      content: `<USER_REQUEST>\nantigravity prompt ${canary}\n</USER_REQUEST>`,
    },
    { type: "PLANNER_RESPONSE", source: "MODEL", step_index: 1, status: "DONE", content: "antigravity reply" },
  ]);

  return { id, agy };
}

test.skipIf(!dockerAvailable)(
  "Pi, OMP and Antigravity keep separate read-only histories and continue with a matching instance",
  async () => {
    const dir = tempDir("canopy-import-history-agents-");
    const f = await importFixture(dir, { clis: [], historyAgents: true });

    try {
      const { api } = f.gw;
      const { id, agy } = histories(f.home);
      const commands = spyOn(f.host, "handleCommand");
      const { scanId } = await api.scanImport({ workerId: f.workerId });
      const listed = await api.listImportCandidates({ scanId });
      expect(listed.candidates.map((c) => c.agentCli).sort()).toEqual(["antigravity", "oh-my-pi", "pi"]);
      expect(listed.candidates.every((c) => c.continueMode === "history" && c.reason && c.nativeId === id)).toBe(true);
      expect(toJsonString(ui.ListImportCandidatesResponseSchema, listed)).not.toContain(canary);
      expect(
        await failure(
          api.startImport({
            scanId,
            selection: { allMatching: true, filter: { agentClis: ["antigravity"] } },
            mappings: [{ directory: "", target: { kind: "skip" } }],
          }),
        ),
      ).toContain("Every chosen directory is skipped");

      const project = (await api.createProject({ name: "Pi workspace" })).project!;
      const piDir = join(f.home, "project");

      const workspace = (await api.createWorkspace({ projectId: project.id, workerId: f.workerId, rootPath: piDir }))
        .workspace!;

      const { id: runId } = await api.startImport({
        scanId,
        mode: "continue",
        selection: { allMatching: true },
        mappings: [
          { directory: piDir, target: { kind: "workspace", workspaceId: workspace.id } },
          { directory: join(f.home, "other"), target: { kind: "no_project" } },
        ],
      });

      const run = await eventually(
        () => api.getImportRun({ runId, items: true }),
        (r) => !["running", "paused"].includes(r.status),
      );

      expect(run.items.map((i) => [i.agentCli, i.status, i.error]).sort()).toEqual([
        ["antigravity", "done", ""],
        ["oh-my-pi", "done", ""],
        ["pi", "done", ""],
      ]);
      expect(commands.mock.calls.some(([c]) => c.kind.case === "adoptImportedSession")).toBe(false);

      for (const item of run.items) {
        const snap = await f.snapshot(item.threadId);
        const provider = item.agentCli === "antigravity" ? Provider.ANTIGRAVITY : Provider.ACP;
        expect(snap.thread).toMatchObject({
          provider,
          providerThreadId: "",
          providerProfileId: "",
          import: { agentCli: item.agentCli, mode: "history" },
        });
        expect(snap.thread?.projectId === project.id).toBe(item.agentCli === "pi");

        if (item.agentCli === "antigravity")
          expect(snap.thread?.cwd).toBe(join(f.data, "scratch", f.gw.userId, item.threadId));
        expect(snap.turns.map((t) => t.inputText)).toEqual([`${item.agentCli} prompt [redacted]`]);
        expect(
          snap.items.flatMap((i) => (i.item?.content.case === "agentMessage" ? [i.item.content.value.text] : [])),
        ).toEqual([`${item.agentCli} reply`]);
        expect(await failure(api.sendMessage({ threadId: item.threadId, text: "test" }))).toContain(
          "was imported as history",
        );
      }

      appendFileSync(agy, JSON.stringify({ step_index: 2, type: "ERROR_MESSAGE", content: "new data" }) + "\n");
      const rescanned = await api.scanImport({ workerId: f.workerId });
      const again = await api.listImportCandidates({ scanId: rescanned.scanId });
      expect(again.importable).toBe(0);
      expect(again.candidates.every((c) => c.status === "imported")).toBe(true);

      const ompId = run.items.find((i) => i.agentCli === "oh-my-pi")!.threadId;
      expect(await failure(api.continueImportedThread({ threadId: ompId }))).toContain("Oh My Pi instance");
      // The instance's id and label deliberately name the other CLI. Only the verified command identifies OMP.
      const fixture = new URL("../../apps/worker/src/providers/antigravity/fixtures/agent.ts", import.meta.url);
      writeFileSync(
        join(dir, "omp"),
        `#!${process.execPath}\nprocess.argv.push("--gemini-dir", ${JSON.stringify(join(dir, "acp"))});\nawait import(${JSON.stringify(fixture.href)});\n`,
        { mode: 0o755 },
      );
      await api.saveProviderInstance({
        create: true,
        harness: Provider.ACP,
        id: "pi",
        label: "Pi",
        kind: ProviderProfileKind.NATIVE,
        workerIds: [f.workerId],
        runtime: { binaryPath: "omp", launchArgs: ["acp"] },
      });
      await eventually(
        () => api.getOverview({}),
        (o) =>
          o.workers.find((w) => w.id === f.workerId)?.providerInstances.some((p) => p.id === "pi" && p.available) ===
          true,
      );
      const piId = run.items.find((i) => i.agentCli === "pi")!.threadId;
      expect(await failure(api.continueImportedThread({ threadId: piId }))).toContain("Pi instance");
      const continued = (await api.continueImportedThread({ threadId: ompId })).thread!;
      expect(continued).toMatchObject({ provider: Provider.ACP, providerProfileId: "pi" });

      const actual = await eventually(
        () =>
          Promise.resolve(
            commands.mock.calls.flatMap(([c]) => {
              if (c.kind.case !== "createThread") return [];
              const spec = c.kind.value.thread ?? c.kind.value.profiledThread?.thread;

              return spec?.threadId === continued.id ? [spec] : [];
            })[0],
          ),
        Boolean,
      );

      expect(actual?.instructions).toContain("imported from Oh My Pi");
      expect(actual?.instructions).toContain("User: oh-my-pi prompt [redacted]");
      expect(actual?.instructions).toContain("Assistant: oh-my-pi reply");

      // A CLI may also record a session Canopy started. The profile's id ("pi") is not its CLI.
      const session = await eventually(
        () => api.getThread({ threadId: continued.id }),
        (r) => !!r.thread?.providerThreadId,
      );

      const nativeId = session.thread!.providerThreadId;
      histories(f.home, nativeId);
      const { scanId: latest } = await api.scanImport({ workerId: f.workerId });

      const candidates = (await api.listImportCandidates({ scanId: latest })).candidates.filter(
        (c) => c.nativeId === nativeId,
      );

      expect(candidates.map((c) => [c.agentCli, c.status, c.threadId]).sort()).toEqual([
        ["antigravity", "new", ""],
        ["oh-my-pi", "in_canopy", continued.id],
        ["pi", "new", ""],
      ]);
      const existing = candidates.find((c) => c.agentCli === "oh-my-pi")!;
      expect(
        await failure(api.startImport({ scanId: latest, selection: { included: [existing.sourceKey] } })),
      ).toContain("already imported");
    } finally {
      await f.close();
    }
  },
  60_000,
);
