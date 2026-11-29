import { expect, test } from "bun:test";
import { mkdirSync, renameSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create, toJsonString } from "@bufbuild/protobuf";
import {
  ImportPageSchema,
  ImportScanSchema,
  ItemStatus,
  ReadImportPageSchema,
  type ImportedTurn,
} from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { tempDirs } from "@canopy/testing";
import { treeFingerprint } from "./fixtures/install.ts";
import { MASK } from "./masking.ts";
import { readImportPage } from "./pages.ts";
import { WorkerImport } from "./service.ts";

const temp = tempDirs();
const secret = "synthetic-history-access-token";
const session = crypto.randomUUID();

function fixture() {
  const root = temp("canopy-import-antigravity-");
  const home = join(root, ".gemini", "antigravity-cli");
  const logs = join(home, "brain", session, ".system_generated", "logs");
  mkdirSync(logs, { recursive: true });

  const service = new WorkerImport({
    dataDir: join(root, "worker"),
    homes: () => ({
      antigravity: home,
      claude: join(root, ".claude"),
      codex: join(root, ".codex"),
      grok: join(root, ".grok"),
    }),
    config: () => undefined,
  });

  return { root, home, logs, file: join(logs, "transcript_full.jsonl"), service };
}

// agy 1.5.20 --print against a local Gemini fixture: USER_INPUT wraps the text with local metadata,
// PLANNER_RESPONSE carries reasoning and calls, and the following model steps hold the tool results.
function step(index: number, type: string, fields: JsonObject) {
  return (
    JSON.stringify({
      step_index: index,
      type,
      source: type === "USER_INPUT" ? "USER_EXPLICIT" : "MODEL",
      status: "DONE",
      created_at: `2026-11-29T10:00:0${index}Z`,
      ...fields,
    }) + "\n"
  );
}

function prompt(index: number, text: string) {
  return step(index, "USER_INPUT", {
    content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nLOCAL_ONLY\n</ADDITIONAL_METADATA>`,
  });
}

function items(turn: ImportedTurn) {
  return turn.events.flatMap((event) =>
    event.body.case === "itemCompleted" && event.body.value.item ? [event.body.value.item] : [],
  );
}

test("imports agy's full transcript as paged turns with masked calls, results and explicit prompts", async () => {
  const { root, home, logs, file, service } = fixture();
  mkdirSync(join(home, "cache"));
  writeFileSync(join(home, "cache", "last_conversations.json"), JSON.stringify({ [root]: session }));
  writeFileSync(join(home, "settings.json"), JSON.stringify({ env: { API_TOKEN: secret } }));
  writeFileSync(join(logs, "transcript.jsonl"), prompt(0, "ABRIDGED"));
  writeFileSync(
    file,
    prompt(0, `Inspect ${secret}`) +
      step(1, "SYSTEM_MESSAGE", { source: "SYSTEM", content: "INTERNAL_ONLY" }) +
      step(2, "PLANNER_RESPONSE", {
        model: "gemini-3.1-pro-low",
        thinking: "Check the fixture.",
        tool_calls: [
          { name: "read_file", args: { Path: `/workspace/${secret}` } },
          { name: "read_file", args: { Path: "/missing" } },
        ],
      }) +
      step(3, "GENERIC", { content: `Read one file with ${secret}.` }) +
      step(4, "GENERIC", { status: "INVALID", error: "Missing path" }) +
      step(5, "PLANNER_RESPONSE", { model: "gemini-3.1-pro-low", content: "Done." }) +
      prompt(6, "Follow up") +
      "{broken\n" +
      step(7, "PLANNER_RESPONSE", { model: "gemini-3.1-pro-low", content: "Second answer." }),
  );
  const before = treeFingerprint(home);
  const scan = await service.scan(["antigravity"]);
  expect(scan.threads).toHaveLength(1);
  const summary = scan.threads[0]!;
  expect(summary).toMatchObject({
    nativeId: session,
    turns: 2,
    cwd: root,
    cwdExists: true,
    preview: `Inspect ${MASK}`,
  });
  const scanJson = toJsonString(ImportScanSchema, scan);

  for (const text of [secret, "ABRIDGED", "LOCAL_ONLY", "Second answer.", "Check the fixture."])
    expect(scanJson).not.toContain(text);

  const base = { threadId: crypto.randomUUID(), sourceKey: summary.sourceKey, snapshot: summary.snapshot };
  const whole = readImportPage(service, create(ReadImportPageSchema, base));
  const first = readImportPage(service, create(ReadImportPageSchema, { ...base, maxBytes: 1 }));

  const last = readImportPage(
    service,
    create(ReadImportPageSchema, { ...base, maxBytes: 1, cursor: first.nextCursor }),
  );

  expect(first.done).toBe(false);
  expect(last.done).toBe(true);
  expect([...first.turns, ...last.turns]).toEqual(whole.turns);
  expect(last.skippedLines).toBe(1);
  expect(whole.turns.map((turn) => [turn.prompt, turn.model, turn.status])).toEqual([
    [`Inspect ${MASK}`, "gemini-3.1-pro-low", "completed"],
    ["Follow up", "gemini-3.1-pro-low", "completed"],
  ]);
  const steps = items(whole.turns[0]!);
  expect(steps.map((item) => [item.content.case, item.status])).toEqual([
    ["reasoning", ItemStatus.COMPLETED],
    ["toolCall", ItemStatus.COMPLETED],
    ["toolCall", ItemStatus.FAILED],
    ["agentMessage", ItemStatus.COMPLETED],
  ]);
  expect(steps[1]?.content.value).toMatchObject({
    name: "read_file",
    inputJson: JSON.stringify({ Path: `/workspace/${MASK}` }),
    output: `Read one file with ${MASK}.`,
  });
  expect(steps[2]?.content.value).toMatchObject({ isError: true, output: "Missing path" });
  const pageJson = toJsonString(ImportPageSchema, whole);

  for (const text of ["LOCAL_ONLY", "INTERNAL_ONLY", "ABRIDGED", secret]) expect(pageJson).not.toContain(text);
  expect(treeFingerprint(home)).toBe(before);
});

test("a paged import rejects rewritten log data and symlink replacements, including nested log directories", async () => {
  const { service, root, home, logs, file } = fixture();
  const text = prompt(0, "First") + step(1, "PLANNER_RESPONSE", { content: "A".repeat(70_000) }) + prompt(2, "Second");
  writeFileSync(file, text);
  const summary = (await service.scan(["antigravity"])).threads[0]!;
  expect(summary.cwd).toBe("");
  const base = { threadId: crypto.randomUUID(), sourceKey: summary.sourceKey, snapshot: summary.snapshot, maxBytes: 1 };
  const first = readImportPage(service, create(ReadImportPageSchema, base));
  const next = create(ReadImportPageSchema, { ...base, cursor: first.nextCursor });
  writeFileSync(file, text.replace("Second", "Forged"));
  utimesSync(file, new Date(0), new Date(0));
  expect(() => readImportPage(service, next)).toThrow("the source changed since the scan");

  const outside = join(root, "outside");
  renameSync(logs, outside);
  symlinkSync(outside, logs, "dir");
  expect(() => readImportPage(service, next)).toThrow("symbolic link");
  expect((await service.scan(["antigravity"])).threads).toHaveLength(0);
  const db = join(home, "conversations");
  mkdirSync(db);
  writeFileSync(join(db, `${crypto.randomUUID()}.db`), "PRIVATE_DB_ONLY");
  expect((await service.scan(["antigravity"])).threads).toHaveLength(0);
});
