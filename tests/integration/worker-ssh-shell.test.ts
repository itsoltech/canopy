import { expect, test } from "bun:test";
import { existsSync, mkdirSync, realpathSync, renameSync, symlinkSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import {
  AgentToolCallSchema,
  type AgentToolResult,
  InteractionKind,
  InteractionResponseSchema,
  PermissionMode,
  Provider,
  ThreadEventSchema,
  ThreadSpecSchema,
  TurnOutcome,
  WelcomeSchema,
} from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { ManagedRuntime, Schema } from "effect";
import { Journal } from "../../apps/worker/src/journal/index.ts";
import { SSH_SHELL } from "../../apps/worker/src/providers/ssh-shell-tool.ts";
import { THREAD_SHELL } from "../../apps/worker/src/providers/thread-shell-tool.ts";
import { HostContext } from "../../apps/worker/src/runtime/host-context.ts";
import { HostState } from "../../apps/worker/src/runtime/host-state.ts";
import { startSshShell, systemSsh } from "../../apps/worker/src/runtime/ssh-shell-process.ts";
import { SshShells } from "../../apps/worker/src/runtime/ssh-shells.ts";
import { ThreadShells } from "../../apps/worker/src/runtime/thread-shells.ts";
import { startShellServer } from "./support/ssh-shell-server.ts";

const temp = tempDirs();
const sshTest = test.skipIf(process.platform === "win32" || !systemSsh());

const parseContext = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      target: Schema.String,
      session_id: Schema.String,
      expected_cwd: Schema.String,
      user: Schema.String,
      hostname: Schema.String,
    }),
  ),
);

function readContext(result: AgentToolResult) {
  const line = result.content.split("\n").find((value) => value.startsWith("Remote SSH "));

  if (!line) throw new Error(result.content);

  return parseContext(line.slice("Remote SSH ".length));
}

async function fixture() {
  const dataDir = realpathSync(temp("canopy-ssh-data-"));
  const cwd = realpathSync(temp("canopy-ssh-local-"));
  const remote = realpathSync(temp("canopy-ssh-remote-"));
  const server = await startShellServer(systemSsh()!, dataDir, remote);
  const runtime = ManagedRuntime.make(Journal.layer(join(dataDir, "journal.db")));
  const state = new HostState({ runtime, dataDir, clientVersion: "test" });
  const ctx = new HostContext(state, { applyConfig: async () => ({}), sendPreviews: () => {} });
  const shells = new ThreadShells(ctx, new SshShells((_, dir, target) => startSshShell(server.wrapper, dir, target)));
  const requests: string[] = [];
  const welcome = create(WelcomeSchema, { sshOwnerApprovalV1: true });
  state.link = {
    welcome,
    messages: { async *[Symbol.asyncIterator]() {} },
    closed: Promise.resolve({}),
    close: () => {},
    send(payload) {
      if (payload.case === "interactionRequest" && !payload.value.cancelled && payload.value.requestId)
        requests.push(payload.value.requestId);
    },
  };
  const id = crypto.randomUUID();

  function begin(permissionMode = PermissionMode.FULL_ACCESS, threadId = id) {
    const turnId = crypto.randomUUID();
    const spec = create(ThreadSpecSchema, { threadId, cwd, provider: Provider.CLAUDE, permissionMode });
    state.cwds.set(threadId, cwd);
    state.threadProviders.set(threadId, spec.provider);
    const chosen = shells.prepare(spec, turnId, permissionMode, state.turnAdmissions.current(threadId));
    state.running.add(threadId + "/" + turnId);

    return {
      enabled: chosen.enableSshShell,
      finish() {
        shells.observe(
          create(ThreadEventSchema, {
            threadId,
            turnId,
            body: { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } },
          }),
        );
        state.running.delete(threadId + "/" + turnId);
      },
      call(
        args: Record<string, string | number>,
        toolName: string = SSH_SHELL,
        callId = crypto.randomUUID(),
        expiresAt?: Date,
      ) {
        return shells.call(
          create(AgentToolCallSchema, {
            threadId,
            turnId,
            itemId: crypto.randomUUID(),
            callId,
            ...(expiresAt && { expiresAt: timestampFromDate(expiresAt) }),
            toolName,
            argumentsJson: JSON.stringify(args),
          }),
          undefined,
          () => true,
        );
      },
    };
  }

  return {
    begin,
    welcome,
    server,
    remote,
    requests,
    cwd,
    open: { action: "open", target: server.target },
    answer(allow: boolean) {
      const requestId = requests.shift();
      const prompt = requestId && state.interactions.get(requestId);

      if (!prompt) throw new Error("Missing permission request");
      state.interactions.delete(requestId);
      prompt.resolve(create(InteractionResponseSchema, { requestId, allow, allowForSession: true }));
      expect(prompt.request.expiresAt).toBeDefined();
      expect(prompt.request).toMatchObject({ kind: InteractionKind.PERMISSION, toolName: SSH_SHELL, threadId: id });

      return JSON.parse(prompt.request.requestJson);
    },
    async close() {
      await shells.close();
      await server.close();
      state.secrets.close();
      await runtime.dispose();
    },
  };
}

sshTest(
  "one remote shell retains state across turns and checks its physical directory immediately before execution",
  async () => {
    const f = await fixture();
    const first = f.begin();
    const nested = join(f.remote, "project 'a'\n");
    mkdirSync(nested);

    try {
      expect(first.enabled).toBe(true);
      const initial = readContext(await first.call(f.open));
      expect(initial).toMatchObject({
        target: f.server.target,
        user: f.server.user,
        hostname: hostname(),
        expected_cwd: f.remote,
      });
      const { target, session_id } = initial;
      const run = { action: "run", target, session_id, expected_cwd: f.remote };
      const moved = await first.call({ ...run, command: "export REMOTE_TEST=value; cd \"project 'a'\n\"" });
      expect(readContext(moved).expected_cwd).toBe(nested);
      first.finish();
      const { call } = f.begin();
      const sibling = f.begin(PermissionMode.FULL_ACCESS, crypto.randomUUID());
      expect((await sibling.call({ action: "status" })).content).toContain("No open SSH");
      expect(readContext(await call({ action: "status" })).session_id).toBe(session_id);
      expect((await call({ command: 'printf "%s:%s" "$PWD" "$REMOTE_TEST"' }, THREAD_SHELL)).content).toEndWith(
        f.cwd + ":",
      );
      const next = { ...run, expected_cwd: nested, command: "touch unexpected" };
      expect((await call({ ...next, expected_cwd: f.remote })).content).toContain("directory mismatch");
      expect((await call({ ...next, target: target + "1" })).content).toContain("target or directory mismatch");
      expect((await call({ ...next, session_id: crypto.randomUUID() })).content).toContain("session mismatch");
      expect((await call({ ...next, command: "false && rm -rf ." })).content).toContain("Refused broad");
      expect((await call({ ...next, command: 'false && rm -rf "$PWD"/*' })).content).toContain("Refused broad");
      expect((await call({ ...next, command: "cd missing; touch unexpected" })).content).toContain("Run cd separately");
      expect((await call({ ...next, command: "printf ok\u202e" })).content).toContain("control characters");
      const read = await call({ ...next, command: 'printf "%s" "$REMOTE_TEST"; (exit 27)' });
      expect(read.content).toStartWith("Exit code 27\n");
      expect(read.content).toEndWith("\nvalue");
      const renamed = join(f.remote, "moved");
      renameSync(nested, renamed);
      mkdirSync(nested);
      const stale = await call(next);
      expect(stale.content).toContain("Remote directory changed");
      expect(readContext(stale).expected_cwd).toBe(renamed);

      for (const dir of [f.remote, nested, renamed, f.cwd]) expect(existsSync(join(dir, "unexpected"))).toBe(false);
      const current = { ...next, expected_cwd: renamed };
      const verify = 'printf "%s:%s" "$PWD" "$REMOTE_TEST"';
      expect((await call({ ...current, command: verify })).content).toEndWith(renamed + ":value");
      expect((await call({ ...current, command: 'touch "$PWD/checked"' })).isError).toBe(false);
      expect(existsSync(join(renamed, "checked"))).toBe(true);
      symlinkSync(renamed, join(f.remote, "link"));
      expect(readContext(await call({ ...current, command: "cd ../link" })).expected_cwd).toBe(renamed);
      expect((await call({ ...current, command: verify })).content).toEndWith(renamed + ":value");
      expect(readContext(await call({ ...current, command: "cd .." })).expected_cwd).toBe(f.remote);
      expect((await call({ action: "close", session_id })).isError).toBe(false);
      expect((await call(next)).content).toContain("No open SSH");
      expect(f.server.authenticated).toBe(1);
      expect(f.requests).toEqual([]);
    } finally {
      await f.close();
    }
  },
  15_000,
);

sshTest(
  "SSH approvals cover only the requested connection or command, even when the client requests a grant",
  async () => {
    const f = await fixture();

    try {
      for (const mode of [PermissionMode.READ_ONLY, PermissionMode.FULL_AUTO]) {
        const turn = f.begin(mode);
        expect(turn.enabled).toBe(false);
        expect((await turn.call(f.open)).content).toContain("unavailable");
        turn.finish();
      }

      for (const mode of [PermissionMode.ASK, PermissionMode.ACCEPT_EDITS]) {
        const { call, enabled, finish } = f.begin(mode);
        expect(enabled).toBe(true);
        const refused = call(f.open);
        expect(f.answer(false)).toMatchObject({
          command: `ssh -F none -p ${f.server.port} ${f.server.user}@127.0.0.1`,
        });
        expect((await refused).content).toContain("denied");
        const opening = call(f.open);
        f.answer(true);
        const { session_id, target, expected_cwd } = readContext(await opening);
        const run = { action: "run", session_id, target, expected_cwd, command: "touch unexpected" };
        const rejected = call(run);
        expect(f.answer(false)).toMatchObject({
          cwd: f.remote,
          command: run.command,
          reason: expect.stringContaining(target),
        });
        expect((await rejected).content).toContain("denied");
        const approved = call({ ...run, command: "printf ok" });
        f.answer(true);
        expect((await approved).content).toEndWith("\nok");
        const stale = call(run);
        f.answer(true);
        finish();
        expect((await stale).content).toContain("cancelled");
        expect(existsSync(join(f.remote, "unexpected"))).toBe(false);
      }

      expect(f.server.attempts).toBe(2);
    } finally {
      await f.close();
    }
  },
  15_000,
);

sshTest(
  "host verification precedes authentication and a broken SSH command is never replayed",
  async () => {
    const f = await fixture();
    const { call } = f.begin();

    try {
      expect((await call(f.open, SSH_SHELL, crypto.randomUUID(), new Date(0))).content).toContain("expired");
      expect((await call({ ...f.open, target: "-oProxyCommand=true" })).content).toContain("Use user@host");
      expect((await call({ ...f.open, identity_file: "identity" })).content).toContain("Invalid SSH action");
      expect(f.server.attempts).toBe(0);
      f.server.trustHost(false);
      expect((await call(f.open)).content).toContain("Could not verify");
      expect(f.server.attempts).toBe(1);
      expect(f.server.authenticated).toBe(0);
      f.server.trustHost(true);
      const { session_id, target, expected_cwd } = readContext(await call(f.open));
      const once = { action: "run", session_id, target, expected_cwd, command: "echo once >> count; exit 0" };
      const id = crypto.randomUUID();
      expect((await call(once, SSH_SHELL, id)).content).toContain("may have run");
      expect((await call(once, SSH_SHELL, id)).content).toContain("Duplicate shell request");
      expect((await call(once)).content).toContain("No open SSH");
      expect(await Bun.file(join(f.remote, "count")).text()).toBe("once\n");
      expect(f.server.authenticated).toBe(1);
      const next = readContext(await call(f.open));
      expect((await call(once)).content).toContain("session mismatch");
      const slow = await call({ ...once, session_id: next.session_id, command: "exec /bin/sleep 30", timeout_ms: 100 });
      expect(slow.content).toContain("Command timed out");
      expect((await call({ action: "status" })).content).toContain("No open SSH");
      expect(f.server.authenticated).toBe(2);
    } finally {
      await f.close();
    }
  },
  15_000,
);

sshTest(
  "an older gateway, elapsed deadline and connection loss while awaiting consent fail closed",
  async () => {
    const f = await fixture();

    try {
      f.welcome.sshOwnerApprovalV1 = false;
      const legacy = f.begin(PermissionMode.ASK);
      expect(legacy.enabled).toBe(false);
      expect((await legacy.call(f.open)).content).toContain("unavailable");
      legacy.finish();
      f.welcome.sshOwnerApprovalV1 = true;
      const { call } = f.begin(PermissionMode.ASK);
      expect((await call(f.open, SSH_SHELL, crypto.randomUUID(), new Date(0))).isError).toBe(true);
      expect(f.requests).toEqual([]);
      expect(f.server.attempts).toBe(0);
      const opening = call(f.open);
      f.answer(true);
      const { target, session_id, expected_cwd } = readContext(await opening);
      const pending = call({ action: "run", target, session_id, expected_cwd, command: "touch unexpected" });
      expect(f.requests).toHaveLength(1);
      f.server.disconnect();
      expect((await pending).content).toContain("cancelled");
      expect((await call({ action: "status" })).content).toContain("No open SSH");
      expect(existsSync(join(f.remote, "unexpected"))).toBe(false);
    } finally {
      await f.close();
    }
  },
  10_000,
);
