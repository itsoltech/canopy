import { expect, test } from "bun:test";
import { existsSync, mkdirSync, realpathSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import {
  AgentToolCallSchema,
  InteractionKind,
  InteractionResponseSchema,
  InterruptTurnSchema,
  PermissionMode,
  Provider,
  ThreadEventSchema,
  ThreadSpecSchema,
  ThreadSecretDeliverySchema,
  TurnOutcome,
  WelcomeSchema,
  WorkerConfigSchema,
  ui,
} from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { processGovernor } from "@canopy/process-governor";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ManagedRuntime } from "effect";
import { applyWorkerConfig } from "../config/remote.ts";
import { Journal } from "../journal/index.ts";
import { platformMcp } from "../providers/mcp-bus.ts";
import { THREAD_SHELL } from "../providers/thread-shell-tool.ts";
import { HostContext } from "./host-context.ts";
import { HostState } from "./host-state.ts";
import { deliverThreadSecret } from "./session.ts";
import { projectSecretGuard } from "./project-secret-guard.ts";

const temp = tempDirs();
const windows = process.platform === "win32";

function fixture() {
  const dataDir = realpathSync(temp("canopy-shell-"));
  const cwd = realpathSync.native(temp("canopy-shell-work-"));
  const threadId = crypto.randomUUID();
  const configPath = join(realpathSync(temp("canopy-shell-config-")), "worker.toml");
  writeFileSync(configPath, "fixture", { mode: 0o600 });
  const runtime = ManagedRuntime.make(Journal.layer(join(dataDir, "journal.db")));
  const state = new HostState({ runtime, dataDir, configPath, clientVersion: "test" });
  const ctx = new HostContext(state, { applyConfig: async () => ({}), sendPreviews: () => {} });
  const requests: string[] = [];
  state.link = {
    welcome: create(WelcomeSchema),
    messages: { async *[Symbol.asyncIterator]() {} },
    closed: Promise.resolve({}),
    close: () => {},
    send(payload) {
      if (payload.case === "interactionRequest" && !payload.value.cancelled && payload.value.requestId)
        requests.push(payload.value.requestId);
    },
  };

  const spec = create(ThreadSpecSchema, {
    threadId,
    cwd,
    provider: Provider.CLAUDE,
    permissionMode: PermissionMode.FULL_ACCESS,
  });

  function begin(mode = PermissionMode.FULL_ACCESS, thread = spec) {
    const turnId = crypto.randomUUID();
    state.cwds.set(thread.threadId, cwd);
    state.threadProviders.set(thread.threadId, thread.provider);
    const chosen = ctx.shells.prepare(thread, turnId, mode, state.turnAdmissions.current(thread.threadId));
    state.running.add(thread.threadId + "/" + turnId);

    return {
      threadId: thread.threadId,
      turnId,
      enabled: chosen.enableThreadShell,
      finish() {
        ctx.shells.observe(
          create(ThreadEventSchema, {
            threadId: thread.threadId,
            turnId,
            body: { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } },
          }),
        );
        state.running.delete(thread.threadId + "/" + turnId);
      },
      run(command: string, extra = {}, callId = crypto.randomUUID(), current = () => true) {
        return ctx.ops.callTool(
          create(AgentToolCallSchema, {
            threadId: thread.threadId,
            turnId,
            itemId: crypto.randomUUID(),
            callId,
            toolName: THREAD_SHELL,
            argumentsJson: JSON.stringify({ command, ...extra }),
          }),
          undefined,
          undefined,
          current,
        );
      },
    };
  }

  return {
    ctx,
    configPath,
    state,
    spec,
    begin,
    requests,
    async close() {
      await ctx.shells.close();
      state.secrets.close();
      await runtime.dispose();
    },
  };
}

const setup = windows
  ? "$env:THREAD_FIXTURE = 'retained'; Set-Location nested"
  : "export THREAD_FIXTURE=retained; cd nested";

const read = windows
  ? 'Write-Output ("value=" + $env:THREAD_FIXTURE + " path=" + $PWD.Path)'
  : 'printf "value=%s path=%s" "$THREAD_FIXTURE" "$PWD"';

test("authenticated MCP calls retain a shell across turns, isolate sibling threads and honor reset", async () => {
  const f = fixture();
  const { threadId, cwd } = f.spec;
  mkdirSync(join(cwd, "nested"));
  const first = f.begin();
  const client = new Client({ name: "Canopy shell fixture", version: "1" });

  const bridge = platformMcp({
    threadId,
    depth: 0,
    turnId: () => first.turnId,
    agentBus: false,
    enableThreadShell: Boolean(first.enabled),
    callTool: (call, signal) => f.ctx.ops.callTool(call, signal, undefined, () => call.turnId === first.turnId),
  });

  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(bridge.server.url), {
        requestInit: { headers: Object.fromEntries(bridge.server.headers.map(({ name, value }) => [name, value])) },
      }),
    );
    expect((await client.listTools({})).tools.map((t) => t.name)).toEqual([THREAD_SHELL]);

    const unbound = await f.ctx.ops.callTool(
      create(AgentToolCallSchema, {
        threadId,
        turnId: first.turnId,
        itemId: crypto.randomUUID(),
        callId: crypto.randomUUID(),
        toolName: THREAD_SHELL,
        argumentsJson: JSON.stringify({ command: setup }),
      }),
    );

    expect(unbound.content).toContain("unavailable");
    const response = await client.callTool({ name: THREAD_SHELL, arguments: { command: setup } });
    expect(response.isError).toBeFalsy();
    first.finish();
    const next = f.begin();
    const other = f.begin(PermissionMode.FULL_ACCESS, { ...f.spec, threadId: crypto.randomUUID() });

    expect((await first.run(read)).isError).toBe(true);
    expect((await next.run(read)).content).toContain("value=retained path=" + join(cwd, "nested"));
    expect((await other.run(read)).content).toContain("value= path=" + cwd);
    expect((await next.run(read, { reset: true })).content).toContain("value= path=" + cwd);
    expect(f.requests).toEqual([]);
  } finally {
    await client.close().finally(bridge.close);
    await f.close();
  }
}, 20_000);

function sandboxFixture(state: HostState, executable: string) {
  const config = applyWorkerConfig(
    create(WorkerConfigSchema, {
      codex: { enabled: true, executablePath: executable },
    }),
    { which: () => executable, version: () => "codex-cli 0.180.0", realDirectory: (path) => path },
  );

  if (!config.applied) throw new Error("Missing launcher");
  state.config = config.config;
}

test.skipIf(windows)("an approval covers one raw command and cannot cross a mode change or a disconnect", async () => {
  const f = fixture();
  const { threadId, cwd } = f.spec;
  const launcher = join(f.state.options.dataDir, "launcher");
  // Exercise the real persistent process and the interaction bridge without installing a provider.
  writeFileSync(
    launcher,
    '#!/bin/sh\n[ "$1" = sandbox ] && [ -n "$4" ] && [ "$5" = -C ] && [ "$7" = -- ] || exit 1\ncd "$6" || exit 1\nshift 7\nexec "$@"\n',
    { mode: 0o700 },
  );
  sandboxFixture(f.state, launcher);
  mkdirSync(join(cwd, "nested"));
  const { run, turnId, finish } = f.begin(PermissionMode.ASK);

  const answer = (allow: boolean) => {
    const requestId = f.requests.shift();

    if (!requestId) throw new Error("Missing permission request");
    const prompt = f.state.interactions.get(requestId);

    if (!prompt) throw new Error("Approval already resolved");
    f.state.interactions.delete(requestId);
    prompt.resolve(create(InteractionResponseSchema, { requestId, allow, allowForSession: true }));

    return prompt.request;
  };

  try {
    const initial = run(setup);
    expect((await run("touch raced")).content).toContain("busy");
    expect(answer(true)).toMatchObject({ threadId, turnId, kind: InteractionKind.PERMISSION, toolName: THREAD_SHELL });
    expect((await initial).isError).toBe(false);
    const command = "touch rejected";
    const denied = run(command);
    const prompt = answer(false);
    expect(JSON.parse(prompt.requestJson)).toMatchObject({ command, cwd: join(cwd, "nested") });
    expect((await denied).content).toContain("denied");
    expect(existsSync(join(cwd, "nested", "rejected"))).toBe(false);
    let active = true;
    const ending = run("touch ending", {}, crypto.randomUUID(), () => active);
    answer(true);
    active = false;
    expect((await ending).content).toContain("cancelled");
    expect(existsSync(join(cwd, "nested", "ending"))).toBe(false);
    const late = run("touch late");
    answer(true);
    const applied = f.ctx.shells.changingPermissions(threadId, turnId);
    expect((await late).content).toContain("cancelled");
    expect(existsSync(join(cwd, "nested", "late"))).toBe(false);
    f.ctx.shells.observe(
      create(ThreadEventSchema, {
        threadId,
        turnId,
        body: { case: "turnPermissionsChanged", value: { permissionMode: PermissionMode.ACCEPT_EDITS } },
      }),
    );
    applied?.();
    expect((await run("touch wrong-mode")).content).toContain("Use reset");
    const changed = run(read, { reset: true });
    answer(true);
    expect((await changed).content).toContain("value= path=" + cwd);
    const pending = run("touch stale");
    answer(true);
    finish();
    const next = f.begin(PermissionMode.ASK);
    expect((await pending).content).toContain("cancelled");
    expect(existsSync(join(cwd, "stale"))).toBe(false);
    const waiting = next.run("touch offline", { reset: true });

    if (!f.state.link) throw new Error("Missing link");
    f.ctx.ops.detachGateway(f.state.link);
    expect((await waiting).content).toContain("cancelled");
    expect(existsSync(join(cwd, "offline"))).toBe(false);
  } finally {
    await f.close();
  }
});

test("Stop revokes the grant and interrupts the provider even if shell cleanup later fails", async () => {
  const f = fixture();
  const { threadId, turnId, run } = f.begin(PermissionMode.FULL_ACCESS, { ...f.spec, provider: Provider.CODEX });
  const cleanup = Promise.withResolvers<void>();
  const logged = Promise.withResolvers<string>();
  const reachedProvider = new Error("Provider interrupt received");
  const close = f.ctx.shells.ssh.close;
  f.ctx.shells.ssh.close = () => cleanup.promise;
  f.ctx.ops.log = (message) => logged.resolve(message);
  f.ctx.ops.runCodex = async () => {
    throw reachedProvider;
  };

  try {
    const stop = f.ctx.ops.interruptTurn({
      case: "interruptTurn",
      value: create(InterruptTurnSchema, { threadId, turnId }),
    });

    const after = run(read);
    await expect(stop).rejects.toBe(reachedProvider);
    expect((await after).content).toContain("unavailable");
    expect(await f.state.options.runtime.runPromise(Journal.use((j) => j.wasInterrupted(threadId, turnId)))).toBe(true);
    cleanup.reject(new Error("Cleanup failed"));
    expect(await logged.promise).toContain("Could not clean up the thread shell");
  } finally {
    cleanup.resolve();
    f.ctx.shells.ssh.close = close;
    await f.close();
  }
});

test("private files wait for shell shutdown and block new calls until removal", async () => {
  const f = fixture();
  const { threadId, cwd } = f.spec;
  const closing = Promise.withResolvers<void>();
  const stop = f.ctx.shells.closeThread.bind(f.ctx.shells);
  const requestId = crypto.randomUUID();
  const path = join(f.state.secrets.root, threadId, requestId);

  const delivery = create(ThreadSecretDeliverySchema, {
    threadId,
    requestId,
    revision: 1,
    cwd,
    value: crypto.randomUUID(),
    expiresAt: timestampFromDate(new Date(Date.now() + 60_000)),
  });

  const link = f.state.link!;

  try {
    const first = f.begin();
    expect((await first.run(read)).isError).toBe(false);
    f.ctx.shells.closeThread = async () => {
      throw new Error("Shutdown failed");
    };

    expect((await deliverThreadSecret(f.ctx, link, delivery)).applied).toBe(false);
    expect(existsSync(path)).toBe(false);
    f.ctx.shells.closeThread = async (id) => {
      await stop(id);
      await closing.promise;
    };

    const receipt = deliverThreadSecret(f.ctx, link, delivery);
    const next = f.begin();
    expect((await next.run(read, { reset: true })).content).toContain("private secret file");
    expect(existsSync(path)).toBe(false);
    closing.resolve();
    expect((await receipt).applied).toBe(true);
    expect(existsSync(path)).toBe(true);
    expect((await next.run(read, { reset: true })).content).toContain("private secret file");
    expect((await deliverThreadSecret(f.ctx, link, { ...delivery, remove: true, revision: 2 })).applied).toBe(true);
    expect(existsSync(path)).toBe(false);
    expect((await next.run(read, { reset: true })).isError).toBe(false);
  } finally {
    closing.resolve();
    f.ctx.shells.closeThread = stop;
    await f.close();
  }
});

test.skipIf(windows)("a revoked project file still blocks the shell while deletion is pending", async () => {
  const f = fixture();
  const { threadId, cwd } = f.spec;
  const { secrets } = f.state;
  const turnId = crypto.randomUUID();
  const requestId = crypto.randomUUID();
  const file = join(secrets.root, threadId, requestId);
  const saved = file + ".saved";

  try {
    secrets.beginProjectTurn(threadId, turnId);
    projectSecretGuard(threadId).ready();

    const delivery = create(ThreadSecretDeliverySchema, {
      threadId,
      turnId,
      requestId,
      revision: 1,
      cwd,
      value: crypto.randomUUID(),
      expiresAt: timestampFromDate(new Date(Date.now() + 60_000)),
    });

    expect(secrets.apply(delivery).applied).toBe(true);
    // Make unlink fail, then restore the file while the removal is awaiting retry.
    renameSync(file, saved);
    mkdirSync(file);
    secrets.fenceProjectTurn(threadId, turnId);
    rmdirSync(file);
    renameSync(saved, file);
    const next = f.begin();
    expect((await next.run(read)).content).toContain("private secret file");
    secrets.finishProjectTurn(threadId, turnId);
    expect(existsSync(file)).toBe(false);
    expect((await next.run(read)).isError).toBe(false);
  } finally {
    await f.close();
  }
});

test.skipIf(windows)(
  "a dead shell, a timeout and an unavailable sandbox never replay a command or reuse state",
  async () => {
    const f = fixture();

    try {
      const turn = f.begin();
      const active = processGovernor.snapshot().byKind["harness"] ?? 0;
      const failure = await turn.run("export THREAD_FIXTURE=retained; (exit 27)");
      expect(failure.content).toStartWith("Exit code 27\n");
      expect((await turn.run(read)).content).toContain("value=retained");
      expect((await turn.run("sleep 30 & echo $! > child", { timeout_ms: 300 })).content).toContain("timed out");
      expect(processGovernor.snapshot().byKind["harness"] ?? 0).toBe(active);

      if (process.platform === "linux") {
        const pid = Number(await Bun.file(join(f.spec.cwd, "child")).text());
        expect(pid).toBeGreaterThan(1);

        const stat = await Bun.file("/proc/" + pid + "/stat")
          .text()
          .catch(() => "");

        expect(!stat || /\) [ZX] /.test(stat)).toBe(true);
      }

      expect((await turn.run("touch unexpected")).content).toContain("Use reset");
      expect(existsSync(join(f.spec.cwd, "unexpected"))).toBe(false);
      expect((await turn.run(read, { reset: true })).content).toContain("value= path=");
      expect((await turn.run("echo once >> count; exit 0")).content).toContain("may have run");
      expect((await turn.run("cat count", { reset: true })).content).toEndWith("once\n");
      expect(await Bun.file(join(f.spec.cwd, "count")).text()).toBe("once\n");
      expect((await turn.run("touch invalid", { permission_mode: "full_access" })).isError).toBe(true);
      expect(existsSync(join(f.spec.cwd, "invalid"))).toBe(false);
      turn.finish();
      sandboxFixture(f.state, join(f.state.options.dataDir, "missing-launcher"));
      const restricted = f.begin(PermissionMode.FULL_AUTO);
      expect((await restricted.run("touch unsafe", { reset: true })).content).toContain("could not start");
      expect(existsSync(join(f.spec.cwd, "unsafe"))).toBe(false);
    } finally {
      await f.close();
    }
  },
);

test.skipIf(windows)(
  "an agent shell has a clean environment and checks the directory and call identity before a write",
  async () => {
    const f = fixture();
    const { cwd } = f.spec;
    const { run } = f.begin();
    const nested = join(cwd, "nested");
    const moved = join(cwd, "moved");
    mkdirSync(nested);
    const key = "SHELL_FIXTURE_TOKEN_" + crypto.randomUUID().replaceAll("-", "");
    process.env[key] = "fixture";

    try {
      expect((await run(`test -z "$${key}" && cd nested`)).content).toStartWith("Exit code 0");
      renameSync(nested, moved);
      mkdirSync(nested);
      expect((await run("touch unexpected")).content).toContain("directory changed");
      expect(existsSync(join(moved, "unexpected"))).toBe(false);
      expect(existsSync(join(nested, "unexpected"))).toBe(false);
      const callId = crypto.randomUUID();
      const append = 'echo once >> "$PWD/count"';
      expect((await run(append, {}, callId)).isError).toBe(false);
      expect((await run(append, {}, callId)).content).toContain("Duplicate shell request");
      expect(await Bun.file(join(moved, "count")).text()).toBe("once\n");
    } finally {
      delete process.env[key];
      await f.close();
    }
  },
);

test("restricted roles, browser sessions and read-only agents without a native shell reject stale calls", async () => {
  const f = fixture();

  try {
    const restricted = [
      { ...f.spec, permissionMode: PermissionMode.READ_ONLY },
      { ...f.spec, browserOnly: true },
      { ...f.spec, agentToolPolicy: create(ui.ProjectAgentToolPolicySchema, { disallowedTools: ["Bash"] }) },
    ];

    for (const thread of restricted) {
      const turn = f.begin(thread.permissionMode, thread);
      expect(turn.enabled).toBe(false);
      expect((await turn.run("echo unexpected")).content).toContain("unavailable");
      turn.finish();
    }
  } finally {
    await f.close();
  }
});

test.skipIf(process.env["CANOPY_LIVE"] !== "1" || process.platform !== "linux")(
  "the native sandbox keeps the original workspace boundary after cd and ignores project policy overrides",
  async () => {
    const f = fixture();
    const { cwd, threadId } = f.spec;
    const adjacent = realpathSync(temp("canopy-shell-sibling-"));
    const target = join(adjacent, "outside");
    const codex = process.env["CANOPY_LIVE_CODEX_BIN"] ?? Bun.which("codex");

    if (!codex) throw new Error("Install Codex to run the sandbox check.");
    sandboxFixture(f.state, codex);
    mkdirSync(join(cwd, ".git"));
    mkdirSync(join(cwd, ".codex"));
    writeFileSync(join(cwd, ".codex", "config.toml"), 'sandbox_mode = "danger-full-access"\n');
    const spec = { ...f.spec, threadId, provider: Provider.CODEX };
    const home = join(f.state.options.dataDir, "codex-home");
    mkdirSync(home);
    writeFileSync(join(home, "private"), "fixture");

    try {
      await f.state.options.runtime.runPromise(Journal);
      const writable = f.begin(PermissionMode.FULL_AUTO, spec);
      expect((await writable.run('touch allowed && touch "$TMPDIR/test"')).content).toStartWith("Exit code 0\n");
      expect(existsSync(join(cwd, "allowed"))).toBe(true);
      expect((await writable.run("touch .git/denied")).content).toStartWith("Exit code 1\n");
      expect((await writable.run("cd " + JSON.stringify(adjacent))).content).toStartWith("Exit code 0\n");
      expect((await writable.run("touch outside")).content).toStartWith("Exit code 1\n");
      expect(existsSync(target)).toBe(false);
      expect((await writable.run('test -r "$CODEX_HOME/config.toml"')).content).toStartWith("Exit code 1\n");
      expect((await writable.run("test -r " + JSON.stringify(f.state.secrets.root))).content).toStartWith(
        "Exit code 1\n",
      );
      expect((await writable.run("test -r " + JSON.stringify(f.configPath))).content).toStartWith("Exit code 1\n");

      for (const file of [join(home, "private"), join(f.state.options.dataDir, "journal.db")]) {
        expect(existsSync(file)).toBe(true);
        expect((await writable.run("test -r " + JSON.stringify(file))).content).toStartWith("Exit code 1\n");
      }

      writable.finish();

      for (const mode of [PermissionMode.ASK, PermissionMode.READ_ONLY]) {
        const restricted = f.begin(mode, spec);
        expect((await restricted.run("touch forbidden", { reset: true })).content).toStartWith("Exit code 1\n");
        expect(existsSync(join(cwd, "forbidden"))).toBe(false);
        restricted.finish();
      }

      expect(f.requests).toEqual([]);
    } finally {
      await f.close();
    }
  },
  15_000,
);
