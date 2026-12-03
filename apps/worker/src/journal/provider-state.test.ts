import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { Provider, ThreadSpecSchema } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { Effect, Schema } from "effect";
import { Journal } from "./journal.ts";
import {
  bindClaudeImportedSessionHome,
  claudeImportedSessionHome,
  claudeSessionHome,
  hasClaudeSessionHistory,
  rememberClaudeSession,
} from "../providers/claude/session-state.ts";
import {
  codexCliHome,
  codexSessionPath,
  forgetCodexCliHome,
  hasCodexSessionHistory,
  setCodexSessionHistory,
} from "../providers/codex/session-state.ts";
import { grokSessionCheckpoint } from "../providers/grok/session-state.ts";

const directory = tempDirs();

const withJournal = <A, E>(path: string, use: (j: Journal["Service"]) => Effect.Effect<A, E>) =>
  Effect.runPromise(Journal.use(use).pipe(Effect.provide(Journal.layer(path))));

test("provider, key, scope and session isolate typed values across restart", async () => {
  const path = join(directory("canopy-provider-state-"), "journal.db");
  const count = { provider: "first", key: "cursor", codec: Schema.Int };
  const token = { provider: "second", key: "cursor", codec: Schema.String };
  await withJournal(path, (j) =>
    Effect.gen(function* () {
      yield* j.providerState.set(count, ["thread", "s"], 14);
      yield* j.providerState.bind(token, ["thread", "s"], "0007");
      yield* j.providerState.set(count, ["other-thread", "s"], 15);
      yield* j.providerState.set(count, ["thread", "other-session"], 16);
      yield* j.providerState.set({ ...count, key: "revision" }, ["thread", "s"], 17);
    }),
  );
  await withJournal(path, (j) =>
    Effect.gen(function* () {
      expect(yield* j.providerState.get(count, ["thread", "s"])).toBe(14);
      expect(yield* j.providerState.get(count, ["other-thread", "s"])).toBe(15);
      expect(yield* j.providerState.get(count, ["thread", "other-session"])).toBe(16);
      expect(yield* j.providerState.get({ ...count, key: "revision" }, ["thread", "s"])).toBe(17);
      expect(yield* j.providerState.bind(token, ["thread", "s"], "changed")).toBe("0007");
      yield* j.providerState.remove(token, ["thread", "s"], "changed");
      expect(yield* j.providerState.get(token, ["thread", "s"])).toBe("0007");
      yield* j.providerState.remove(token, ["thread", "s"], "0007");
      expect(yield* j.providerState.get(token, ["thread", "s"])).toBeUndefined();
      expect(yield* j.providerState.get(count, ["thread", "s"])).toBe(14);
    }),
  );
});

async function legacyJournal(path: string) {
  const schema = await Bun.file(join(import.meta.dir, "fixtures/provider-state-before-upgrade.sql")).text();
  const db = new Database(path);

  try {
    db.exec(schema);
    db.exec(`INSERT INTO meta VALUES ('journal_id','existing-journal');
      INSERT INTO open_turns VALUES ('t','codex-turn','invocation'),('c','claude-turn','');
      INSERT INTO turn_harness VALUES ('t','codex-turn','codex','rollout','s',37,'native-turn'),
                                     ('c','claude-turn','claude','open-home','s',12,'');
      DELETE FROM codex_session_paths WHERE thread_id='t';
      DELETE FROM codex_session_history WHERE thread_id='t';
      INSERT INTO turn_interrupts VALUES ('t','codex-turn');
      INSERT INTO codex_cli_homes VALUES ('s','cli');
      INSERT INTO codex_session_history VALUES ('previous','s');
      INSERT INTO codex_session_paths VALUES ('previous','s','closed-rollout');
      INSERT INTO claude_session_homes VALUES ('previous','original-home');
      INSERT INTO claude_native_homes VALUES ('previous','s','switched-home');
      INSERT INTO claude_session_history VALUES ('previous','s',1),('previous','empty',0);
      INSERT INTO claude_import_homes VALUES ('native','s','imported-home'),('account','s','account-home');
      INSERT INTO grok_session_profiles VALUES ('previous','account','s','checkpoint');
      INSERT INTO prepared_thread_providers VALUES ('previous','move',1,'account','adopted',1,0,0,'','adopted','checkout','adopted-home');`);
  } finally {
    db.close();
  }
}

test("upgrades legacy bindings, staged transfers and open harness records without replaying old state on reopen", async () => {
  const path = join(directory("canopy-legacy-journal-"), "journal.db");
  await legacyJournal(path);
  await withJournal(path, (j) =>
    Effect.gen(function* () {
      expect(j.journalId).toBe("existing-journal");
      expect(yield* j.openTurns()).toMatchObject([
        {
          threadId: "t",
          turnId: "codex-turn",
          interruptRequested: true,
          serviceInvocation: "invocation",
          harness: { harness: "codex", transcript: "rollout", sessionId: "s", offset: 37, providerTurn: "native-turn" },
        },
        {
          threadId: "c",
          turnId: "claude-turn",
          interruptRequested: false,
          harness: { harness: "claude", transcript: "open-home", sessionId: "s", offset: 12, providerTurn: "" },
        },
      ]);
      expect(yield* codexCliHome(j, "s")).toBe("cli");
      expect(yield* codexSessionPath(j, "previous", "s")).toBe("closed-rollout");
      expect(yield* codexSessionPath(j, "t", "s")).toBe("rollout");
      expect(yield* hasCodexSessionHistory(j, "previous", "s")).toBe(true);
      expect(yield* claudeSessionHome(j, "previous", "s")).toBe("switched-home");
      expect(yield* claudeSessionHome(j, "previous", "other")).toBe("original-home");
      expect(yield* claudeSessionHome(j, "c", "s")).toBe("open-home");
      expect(yield* hasClaudeSessionHistory(j, "c", "s")).toBe(true);
      expect(yield* hasClaudeSessionHistory(j, "previous", "empty")).toBe(false);
      expect(yield* hasClaudeSessionHistory(j, "previous", "absent")).toBeUndefined();
      expect(yield* hasClaudeSessionHistory(j, "previous", "s")).toBe(true);
      expect(yield* bindClaudeImportedSessionHome(j, "", "s", "new-home")).toBe("imported-home");
      expect(yield* claudeImportedSessionHome(j, "account", "s")).toBe("account-home");
      expect(yield* grokSessionCheckpoint(j, "previous", "account", "s")).toBe("checkpoint");

      yield* forgetCodexCliHome(j, "s", "cli");
      yield* setCodexSessionHistory(j, "previous", "s", false);
      yield* rememberClaudeSession(j, "previous", "empty");
      yield* rememberClaudeSession(j, "previous", "empty", true);
    }),
  );
  // A rollback worker still sees new writes, and its own updates survive another upgrade.
  const rollback = new Database(path);

  try {
    expect(rollback.query("SELECT 1 FROM codex_cli_homes WHERE session_id='s'").get()).toBeNull();
    expect(rollback.query("SELECT has_history FROM claude_session_history WHERE session_id='empty'").get()).toEqual({
      has_history: 1,
    });
    rollback.exec(
      "INSERT INTO codex_cli_homes VALUES ('s','new-cli'); DELETE FROM claude_import_homes WHERE profile_id='native'",
    );
  } finally {
    rollback.close();
  }

  await withJournal(path, (j) =>
    Effect.gen(function* () {
      expect(yield* codexCliHome(j, "s")).toBe("new-cli");
      expect(yield* claudeImportedSessionHome(j, "", "s")).toBeUndefined();
      expect(yield* hasCodexSessionHistory(j, "previous", "s")).toBe(false);
      expect(yield* hasCodexSessionHistory(j, "t", "s")).toBe(true);
      expect(yield* hasClaudeSessionHistory(j, "previous", "empty")).toBe(true);

      const moved = create(ThreadSpecSchema, {
        threadId: "previous",
        providerBindingId: "move",
        provider: Provider.CLAUDE,
        providerProfileId: "account",
        providerThreadId: "adopted",
        cwd: "checkout",
      });

      expect(yield* j.providerMatches(moved)).toBe(true);
      expect(yield* claudeSessionHome(j, "previous", "adopted")).toBe("adopted-home");
      expect(yield* hasClaudeSessionHistory(j, "previous", "adopted")).toBe(true);
      expect(yield* grokSessionCheckpoint(j, "previous", "account", "s")).toBeUndefined();
      expect(yield* claudeImportedSessionHome(j, "account", "s")).toBe("account-home");
    }),
  );
});
