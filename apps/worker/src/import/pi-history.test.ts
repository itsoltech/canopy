import { expect, test } from "bun:test";
import { appendFileSync, mkdirSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { create, toJsonString } from "@bufbuild/protobuf";
import {
  ImportPageSchema,
  ImportScanSchema,
  ReadImportPageSchema,
  type ImportedTurn,
  type ImportThreadSummary,
} from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { tempDirs } from "@canopy/testing";
import { Masker } from "./masking.ts";
import { readImportPage } from "./pages.ts";
import { piImportHomes } from "./pi-homes.ts";
import { type PiCli } from "./pi-tree.ts";
import { WorkerImport } from "./service.ts";

const temp = tempDirs();
const secret = "pi-import-fixture-private-value";
const threadId = "534f0ae6-fce7-4e4d-95b4-e204e9aca8e3";
const timestamp = "2026-01-01T00:00:00.000Z";
const sessionId = "02690d40-467a-4d09-baf9-ca38305bcb9f";

function fixture(shared = false) {
  const home = realpathSync(temp("canopy-import-pi-"));
  const env = shared ? { PI_CODING_AGENT_SESSION_DIR: join(home, "flat") } : {};
  const homes = piImportHomes(home, env);

  class FixtureWorker extends WorkerImport {
    // Supply a synthetic known credential without loading the device owner's unrelated credential stores.
    override masker() {
      return new Masker([secret, "private fixture\ncredential body"]);
    }
  }

  const service = new FixtureWorker({
    dataDir: join(home, "worker"),
    homes: () => ({
      claude: join(home, ".claude"),
      codex: join(home, ".codex"),
      grok: join(home, ".grok"),
      ...homes,
    }),
    config: () => undefined,
  });

  return { service, home, homes };
}

const header = (cwd: string, id = sessionId) => ({ type: "session", id, cwd, timestamp, version: 3 });

const slot = (title: string) => {
  const fields = { type: "title", v: 1, title, updatedAt: timestamp, pad: "" };

  return { ...fields, pad: " ".repeat(255 - Buffer.byteLength(JSON.stringify(fields))) };
};

const message = (id: string, parentId: string | null, body: JsonObject) => ({
  id,
  parentId,
  timestamp,
  type: "message",
  message: body,
});

const user = (id: string, parent: string | null, content: string) => message(id, parent, { role: "user", content });

const assistant = (id: string, parent: string, text: string) =>
  message(id, parent, {
    role: "assistant",
    model: "fixture-model",
    stopReason: "stop",
    content: [{ type: "text", text }],
  });

function writeEntries(file: string, entries: readonly JsonObject[]) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
}

function read(service: WorkerImport, summary: ImportThreadSummary, cursor = "", maxBytes = 0) {
  return readImportPage(
    service,
    create(ReadImportPageSchema, {
      threadId,
      sourceKey: summary.sourceKey,
      snapshot: summary.snapshot,
      cursor,
      maxBytes,
    }),
  );
}

const items = (turn: ImportedTurn | undefined) =>
  turn?.events.flatMap((event) =>
    event.body.case === "itemCompleted" && event.body.value.item ? [event.body.value.item.content] : [],
  ) ?? [];

test.each(["pi", "oh-my-pi"] as const)(
  "%s imports the active branch, preserves tool results, masks output and paginates on complete turns",
  async (cli: PiCli) => {
    const { service, homes, home } = fixture();
    const omp = cli === "oh-my-pi";
    const dir = omp ? join(homes.ompSessions, "-project") : join(homes.piSessions, "--project--");
    const path = join(dir, `2026-01-01T00-00-00-000Z_${sessionId}.jsonl`);
    const title = "Work on " + secret;
    writeEntries(path, [
      ...(omp ? [slot(title)] : []),
      header(home),
      user("old", null, "DISCARDED"),
      assistant("discarded", "old", "DISCARDED"),
      user("a", null, "Find " + secret),
      message("b", "a", {
        role: "assistant",
        model: "fixture-model",
        stopReason: "toolUse",
        content: [
          { type: "thinking", thinking: "Reasoned about " + secret, thinkingSignature: "DO_NOT_EXPORT" },
          { type: "toolCall", name: "bash", id: "call1", arguments: { command: "print " + secret } },
        ],
      }),
      message("c", "b", {
        role: "toolResult",
        toolCallId: "call1",
        content: [{ type: "text", text: "Printed " + secret }],
        isError: false,
      }),
      assistant("d", "c", "Done"),
      { id: "e", parentId: "d", timestamp, type: "compaction", summary: "Summarized" },
      ...(omp
        ? [
            {
              id: "f",
              parentId: "e",
              timestamp,
              type: "custom_message",
              customType: "collab-prompt",
              attribution: "user",
              content: "Next",
              display: true,
            },
          ]
        : [user("f", "e", "Next")]),
      message("g", "f", { role: "assistant", stopReason: "error", errorMessage: "Failure " + secret, content: [] }),
      ...(omp
        ? [{ ...user("h", "old", "DISCARDED"), activeLeafId: "g" }]
        : [{ id: "h", parentId: "g", timestamp, type: "session_info", name: title }]),
    ]);
    const scan = await service.scan([cli]);
    expect(scan.threads).toHaveLength(1);
    const summary = scan.threads[0]!;
    expect([summary.nativeId, summary.title, summary.turns, summary.cwd, summary.format]).toEqual([
      sessionId,
      "Work on [redacted]",
      2,
      home,
      "supported",
    ]);
    expect(summary.flaggedSecrets).toBeGreaterThan(0);
    expect(toJsonString(ImportScanSchema, scan)).not.toContain(secret);

    // A later append may choose an entirely different branch. Frozen pages keep the branch within the scan.
    appendFileSync(path, JSON.stringify(user("post-scan", "old", "NEW")) + "\n");
    const whole = read(service, summary);
    const first = read(service, summary, "", 1);
    const last = read(service, summary, first.nextCursor, 1);
    expect(first.done).toBe(false);
    expect(last.done).toBe(true);
    expect([...first.turns, ...last.turns]).toEqual(whole.turns);
    expect(read(service, summary, first.nextCursor, 1)).toEqual(last);
    expect(whole.turns.map((t) => [t.prompt, t.status])).toEqual([
      ["Find [redacted]", "completed"],
      ["Next", "failed"],
    ]);
    expect(whole.turns[1]?.error).toBe("Failure [redacted]");
    const content = items(whole.turns[0]);
    expect(content.map((item) => item.case)).toEqual([
      "reasoning",
      "commandExecution",
      "agentMessage",
      "contextCompaction",
    ]);
    const command = content[1];
    expect(command?.case === "commandExecution" && [command.value.command, command.value.output]).toEqual([
      "print [redacted]",
      "Printed [redacted]",
    ]);
    const json = toJsonString(ImportPageSchema, whole);

    for (const text of [secret, "DISCARDED", "DO_NOT_EXPORT", "NEW"]) expect(json).not.toContain(text);
  },
);

test("discovery distinguishes shared roots, even when scanning one CLI; a flat override never scans arbitrary descendants", async () => {
  const { service, homes, home } = fixture(true);
  const root = homes.piSessions;
  writeEntries(join(root, "one.jsonl"), [header(home, "pi"), user("a", null, "Pi prompt")]);
  writeEntries(join(root, "two.jsonl"), [slot("OMP"), header(home, "omp"), user("a", null, "OMP prompt")]);
  writeEntries(join(root, "three.jsonl"), [
    { ...header(home, "legacy"), title: "Older OMP" },
    user("a", null, "Older OMP prompt"),
  ]);
  writeEntries(join(root, "job-artifacts", "child.jsonl"), [header(home, "ignored")]);
  const pi = (await service.scan(["pi"])).threads;
  expect(pi.map((t) => [t.nativeId, t.preview])).toEqual([["pi", "Pi prompt"]]);
  const omp = (await service.scan(["oh-my-pi"])).threads;
  expect(omp.map((t) => t.nativeId).sort()).toEqual(["legacy", "omp"]);
  expect((await service.scan(["pi", "oh-my-pi"])).threads).toHaveLength(3);
});

test("a Pi source key stays on its worker; a link or rewritten content cannot replace its scanned file", async () => {
  const first = fixture();
  const second = fixture();
  const filename = "session.jsonl";
  const path = join(first.homes.piSessions, "--project--", filename);
  const elsewhere = join(second.homes.piSessions, "--project--", filename);
  const metadata = { id: "m", parentId: null, timestamp, type: "custom", data: "a".repeat(80 * 1024) };
  const entries = [header(first.home), metadata, user("a", "m", "Prompt A")];
  writeEntries(path, entries);
  writeEntries(elsewhere, [header(second.home), user("a", null, "OTHER OWNER")]);
  symlinkSync(elsewhere, join(dirname(path), "linked.jsonl"));
  const { threads } = await first.service.scan(["pi"]);
  expect(threads).toHaveLength(1);
  const summary = threads[0]!;
  expect(() => read(second.service, summary)).toThrow("source key");
  expect(read(first.service, summary).turns[0]?.prompt).toEqual("Prompt A");
  writeEntries(path, [header(first.home), metadata, user("a", "m", "Prompt B")]);
  utimesSync(path, new Date(0), new Date(0));
  expect(() => read(first.service, summary)).toThrow("changed since the scan");
});

test("older linear journals retain turn IDs across retries and ignore an incomplete last write", async () => {
  const { service, homes, home } = fixture();
  const file = join(homes.piSessions, "--home--", "old.jsonl");
  writeEntries(file, [
    { type: "session", id: sessionId, cwd: home, timestamp },
    { type: "message", timestamp, message: { role: "user", content: [{ type: "text", text: "First" }] } },
    { type: "message", timestamp, message: { role: "assistant", content: [{ type: "text", text: "Answer" }] } },
    { type: "message", timestamp, message: { role: "user", content: "Pending" } },
  ]);
  appendFileSync(file, '{bad}\n{"type":"message","message":');
  const summary = (await service.scan(["pi"])).threads[0]!;
  const first = read(service, summary);
  expect(first.turns.map((t) => [t.prompt, t.status])).toEqual([
    ["First", "completed"],
    ["Pending", "interrupted"],
  ]);
  expect(first.skippedLines).toBe(1);
  expect(read(service, summary).turns).toEqual(first.turns);
});

test("OMP replays out-of-order parents and a cleared leaf; multi-block preview text is masked before shortening", async () => {
  const { homes, home, service } = fixture();
  const dir = join(homes.ompSessions, "-repo");
  const path = join(dir, "session.jsonl");
  const final = assistant("done", "selected", "Reply");

  const selected = message("selected", "shell", {
    role: "user",
    content: [
      { type: "text", text: "private fixture" },
      { type: "text", text: "credential body" },
    ],
  });

  const shell = message("shell", null, {
    role: "bashExecution",
    command: "false",
    output: "",
    exitCode: 1,
    cancelled: false,
  });

  // A late entry can replay a previously captured leaf (including null).
  const late = { type: "model_usage", id: "late", parentId: "shell", activeLeafId: "done", timestamp };
  writeEntries(path, [header(home), final, selected, shell, late]);
  const summary = (await service.scan(["oh-my-pi"])).threads[0]!;
  expect(summary.preview).toBe("!false");
  const page = read(service, summary);
  expect(page.turns.map((t) => [t.prompt, t.status])).toEqual([
    ["!false", "failed"],
    ["[redacted]", "completed"],
  ]);
  expect(items(page.turns[1])[0]?.case).toBe("agentMessage");

  writeEntries(path, [header(home), { ...selected, parentId: null }, { ...final, parentId: "selected" }]);
  expect((await service.scan(["oh-my-pi"])).threads[0]?.preview).toBe("[redacted]");
  appendFileSync(path, JSON.stringify({ ...late, parentId: "done", activeLeafId: null }) + "\n");
  expect((await service.scan(["oh-my-pi"])).threads[0]?.format).toBe("empty");
});

test("large session discovery only samples the file, and oversized branch records fail before loading their bodies", async () => {
  const { homes, home, service } = fixture();
  const path = join(homes.piSessions, "--cwd--", "huge.jsonl");
  writeEntries(path, [header(home), user("old", null, "Private discarded branch")]);
  // The large line has no valid structure; accepting it would silently alter branch ancestry.
  appendFileSync(path, " ".repeat(17 * 1024 ** 2) + "\n");
  appendFileSync(path, JSON.stringify(user("active", null, "Surviving branch")) + "\n");
  const summary = (await service.scan(["pi"])).threads[0]!;
  expect(summary.preview).toBe("");
  expect(summary.turns).toBe(0);
  expect(() => read(service, summary)).toThrow("record exceeds the import size limit");
});

test("Pi and OMP keep configuration separate from explicit, profile-specific and migrated XDG session locations", () => {
  const home = "/test/user";
  expect(piImportHomes(home, {}, "linux")).toEqual({
    pi: home + "/.pi/agent",
    "oh-my-pi": home + "/.omp/agent",
    piSessions: home + "/.pi/agent/sessions",
    ompSessions: home + "/.omp/agent/sessions",
  });

  const env = {
    PI_CODING_AGENT_DIR: "/default-agent",
    OMP_PROFILE: "work",
    PI_PROFILE: "ignored",
    XDG_DATA_HOME: "/data",
    PI_CONFIG_DIR: ".custom",
  };

  for (const platform of ["linux", "darwin"] as const) {
    expect(piImportHomes(home, env, platform, (path) => path === "/data/omp/profiles/work")).toEqual({
      pi: "/default-agent",
      "oh-my-pi": home + "/.custom/profiles/work/agent",
      piSessions: "/default-agent/sessions",
      ompSessions: "/data/omp/profiles/work/sessions",
    });
  }

  expect(piImportHomes(home, { ...env, PI_CODING_AGENT_SESSION_DIR: "/only-sessions" }, "linux").ompSessions).toBe(
    "/only-sessions",
  );
  expect(piImportHomes(home, env, "linux", () => false).ompSessions).toBe(
    home + "/.custom/profiles/work/agent/sessions",
  );
  expect(piImportHomes("C:\\Users\\fixture", { XDG_DATA_HOME: "D:\\data" }, "win32", () => true).ompSessions).toBe(
    "C:\\Users\\fixture\\.omp\\agent\\sessions",
  );
});
