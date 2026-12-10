/**
 * Provider CLIs end to end (docs/provider-cli.md): a real worker process in a throwaway home with fake CLIs — Claude
 * from its native installer, Codex as an npm global package, Grok not installed — reports them over the worker link;
 * the gateway learns the latest versions from a fake registry; installs and updates run the worker's fixed recipes
 * (a fake `claude install`, a fake npm, a fake official installer script served locally) and the new versions are
 * reported back. A failed install leaves the previous CLI working. The gateway refuses what the UI hides: another
 * owner's worker, a CLI with running turns, Homebrew and container installs. Nothing real is installed; the real
 * home directory is never touched.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { CliInstallMethod, PermissionMode, Provider, ProviderProfileKind, ui } from "@canopy/contracts";
import {
  ACP_CLI_UPDATES_CAPABILITY,
  ACP_THREADS_CAPABILITY,
  CLI_INSTALL_UPGRADE_ONLY_CAPABILITY,
} from "@canopy/domain/release/protocol";
import { dockerAvailable } from "@canopy/db/testing";
import { tempDir } from "@canopy/testing";
import { GatewayStore } from "@canopy/gateway/store";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { eventually, failure, startTestGateway, type ScriptedWorker, type TestGateway } from "./support/gateway.ts";

const root = tempDir("canopy-provider-cli-");
const home = join(root, "home");
const prefix = join(home, "npm-global");
const LEAK = "sk-live-should-never-leak-0123456789";

const sh = (path: string, body: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, `#!/bin/sh\n${body}`);
  chmodSync(path, 0o755);
};

/** `claude` as the native installer leaves it; `claude install <v>` adds a version and moves the launcher. 6.6.6 breaks. */
const claudeScript = (version: string) => `V="${version}"
if [ "$1" = "--version" ]; then echo "$V (Claude Code)"; exit 0; fi
if [ "$1" = "install" ]; then
  T="$2"; D="$HOME/.local/share/claude/versions"
  echo "Installing Claude Code native build $T..."
  echo "debug token=supersecret-value key=[$FAKE_API_KEY]"
  if [ "$T" = "1.1.0" ]; then
    while [ ! -f "$HOME/release-claude-install" ]; do sleep 0.05; done
  fi
  if [ "$T" = "6.6.6" ]; then printf '#!/bin/sh\\nexit 1\\n' > "$D/$T"; else sed "s/^V=\\".*\\"/V=\\"$T\\"/" "$0" > "$D/$T"; fi
  chmod +x "$D/$T"; ln -sfn "$D/$T" "$HOME/.local/bin/claude"
  echo "Claude Code successfully installed!"; exit 0
fi
exit 2
`;

const codexScript = (version: string) =>
  `if [ "$1" = "--version" ]; then echo "codex-cli ${version}"; exit 0; fi\nexit 2\n`;

/** npm install --global --prefix P --no-fund --no-audit @openai/codex@V */
const npmScript = `P=""; PKG=""
while [ $# -gt 0 ]; do case "$1" in --prefix) P="$2"; shift;; @openai/codex@*) PKG="$1";; esac; shift; done
V="\${PKG#@openai/codex@}"
F="$P/lib/node_modules/@openai/codex/bin/codex.js"
mkdir -p "$(dirname "$F")" "$P/bin"
printf '#!/bin/sh\\nif [ "$1" = "--version" ]; then echo "codex-cli %s"; exit 0; fi\\nexit 2\\n' "$V" > "$F"; chmod +x "$F"
ln -sfn "$F" "$P/bin/codex"
echo "changed 1 package in 1s"
`;

const grokInstaller = `#!/bin/bash
V="\${1:-2.0.0}"; B="$HOME/.grok/bin"; mkdir -p "$B"
printf '#!/bin/sh\\nif [ "$1" = "--version" ]; then echo "grok %s (fake)"; exit 0; fi\\nexit 2\\n' "$V" > "$B/grok-$V"; chmod +x "$B/grok-$V"
ln -sfn "grok-$V" "$B/grok"
echo "Grok $V installed to $B"
`;

let registryDown = false;

const registry = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request) {
    const path = new URL(request.url).pathname;

    if (path === "/latest/claude") return new Response("1.1.0\n");

    if (path === "/latest/codex")
      return registryDown
        ? new Response("down", { status: 503 })
        : Response.json({ latest: "0.170.0", next: "0.171.0-alpha.1" });

    if (path === "/latest/antigravity/linux_arm64_musl.json")
      return Response.json({ version: "1.6.0", latest: "7.7.7" });

    if (path.startsWith("/latest/antigravity/"))
      return Response.json({ version: "1.5.20", url: "ignored", latest: "7.7.7" });

    if (path === "/latest/grok") return new Response("2.0.0");

    if (path === "/installers/grok/install.sh") return new Response(grokInstaller);

    return new Response("not found", { status: 404 });
  },
});

const base = `http://127.0.0.1:${registry.port}`;

let gw: TestGateway;
let child: ReturnType<typeof Bun.spawn> | undefined;
let output = Promise.resolve("");
let realId = "";

const workerOf = async (id: string) => (await gw.api.getOverview({})).workers.find((w) => w.id === id);

async function addAcpWorker(name: string) {
  const { workerId, credential } = await gw.addWorker(name);

  const worker = await gw.connect(workerId, credential, undefined, {
    hello: {
      capabilities: [
        "cli_install",
        ACP_THREADS_CAPABILITY,
        ACP_CLI_UPDATES_CAPABILITY,
        CLI_INSTALL_UPGRADE_ONLY_CAPABILITY,
      ],
    },
  });

  return { worker, workerId };
}

const tool = (worker: ui.Worker | undefined, provider: Provider) =>
  worker?.cliTools.find((t) => t.tool?.provider === provider);

const settled = (provider: Provider) => (w: ui.Worker | undefined) => {
  const state = tool(w, provider)?.tool?.install?.state;

  return state === "succeeded" || state === "failed";
};

const reportCodex = async (method: CliInstallMethod, installable: boolean, version = "0.164.0") => {
  gw.worker.link.send({
    case: "cliTools",
    value: {
      os: "linux",
      arch: "x64",
      tools: [
        {
          provider: Provider.CODEX,
          method,
          version,
          path: "/home/test/.local/share/mise/shims/codex",
          installable,
          manualCommand: method === CliInstallMethod.MISE ? "mise upgrade npm:@openai/codex" : "",
        },
      ],
    },
  });

  return eventually(
    () => workerOf(gw.workerId),
    (w) => {
      const cli = tool(w, Provider.CODEX)?.tool;

      return cli?.method === method && cli.installable === installable && cli.version === version;
    },
  );
};

describe.skipIf(!dockerAvailable)("provider CLIs (gateway + real worker + fake CLIs and registry)", () => {
  beforeAll(async () => {
    // Claude: native installer layout. Codex: npm global under its own prefix (with its npm). Grok: absent.
    sh(join(home, ".local/share/claude/versions/1.0.0"), claudeScript("1.0.0"));
    mkdirSync(join(home, ".local/bin"), { recursive: true });
    symlinkSync(join(home, ".local/share/claude/versions/1.0.0"), join(home, ".local/bin/claude"));
    sh(join(prefix, "lib/node_modules/@openai/codex/bin/codex.js"), codexScript("0.164.0"));
    mkdirSync(join(prefix, "bin"), { recursive: true });
    symlinkSync(join(prefix, "lib/node_modules/@openai/codex/bin/codex.js"), join(prefix, "bin/codex"));
    sh(join(prefix, "bin/npm"), npmScript);
    mkdirSync(join(root, "tmp"));

    gw = await startTestGateway({
      cliLatest: {
        sources: {
          claude: `${base}/latest/claude`,
          codex: `${base}/latest/codex`,
          grok: `${base}/latest/grok`,
          antigravity: `${base}/latest/antigravity/`,
        },
        allowHttpForTests: true,
      },
      worker: { hello: { host: { os: "linux", arch: "x64" }, capabilities: ["cli_install"] } },
    });

    const added = await gw.runtime.runPromise(
      GatewayStore.use((s) => s.addWorker({ name: "real", ownerUserId: gw.userId })),
    );

    realId = added.workerId;
    // Harness runtimes stay off: this worker only reports and installs CLIs.
    await gw.runtime.runPromise(
      GatewayStore.use((s) =>
        s.setWorkerConfig(
          realId,
          { claude: { enabled: false }, codex: { enabled: false }, grok: { enabled: false } },
          gw.userId,
        ),
      ),
    );
    const config = join(root, "worker.json");
    writeFileSync(
      config,
      JSON.stringify({
        gateway_url: gw.grpcUrl,
        worker_id: realId,
        credential: added.credential,
        data_dir: join(root, "data"),
      }),
      { mode: 0o600 },
    );
    child = Bun.spawn([process.execPath, "apps/worker/src/main.ts", "--config", config], {
      env: {
        HOME: home,
        PATH: `${join(prefix, "bin")}:/usr/bin:/bin`,
        TMPDIR: join(root, "tmp"),
        CLAUDE_CONFIG_DIR: join(home, ".claude"),
        CODEX_HOME: join(home, ".codex"),
        CANOPY_CLI_INSTALLER_BASE_URL: `${base}/installers`,
        FAKE_API_KEY: LEAK,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    output = Promise.all([
      new Response(child.stdout as ReadableStream).text(),
      new Response(child.stderr as ReadableStream).text(),
    ]).then((parts) => parts.join(""));
    await eventually(
      () => workerOf(realId),
      (w) => [Provider.CLAUDE, Provider.CODEX, Provider.GROK].every((p) => tool(w, p)?.tool),
      20_000,
    );
  }, 60_000);

  afterAll(async () => {
    child?.kill("SIGTERM");
    await child?.exited;

    if (process.env["CANOPY_TEST_LOG"] === "1") console.error(await output);
    await gw?.close();
    await registry.stop(true);
  });

  test("discovery is reported over the link: path, version and install method per CLI", async () => {
    const worker = await workerOf(realId);
    expect(worker?.arch).toBe(process.arch);
    const claude = tool(worker, Provider.CLAUDE)!.tool!;
    expect(claude).toMatchObject({
      method: CliInstallMethod.NATIVE,
      version: "1.0.0",
      path: join(home, ".local/bin/claude"),
      installable: true,
    });
    expect(claude.resolvedPath).toEndWith(".local/share/claude/versions/1.0.0");
    expect(tool(worker, Provider.CODEX)!.tool).toMatchObject({
      method: CliInstallMethod.NPM,
      version: "0.164.0",
      path: join(prefix, "bin/codex"),
      installable: true,
    });
    expect(tool(worker, Provider.GROK)!.tool).toMatchObject({
      method: CliInstallMethod.NOT_INSTALLED,
      version: "",
      installable: true,
    });
  });

  test("latest versions from the registry: update available, install offered; a failing source says so", async () => {
    const checked = await gw.api.checkCliUpdates({});
    expect(checked.latest.map((l) => [Provider[l.provider], l.version, l.error])).toEqual([
      ["CLAUDE", "1.1.0", ""],
      ["CODEX", "0.170.0", ""],
      ["GROK", "2.0.0", ""],
      ["ANTIGRAVITY", "1.5.20", ""],
    ]);
    const worker = await workerOf(realId);
    expect(tool(worker, Provider.CLAUDE)).toMatchObject({ updateAvailable: true, action: "update", blockedReason: "" });
    expect(tool(worker, Provider.CODEX)).toMatchObject({ updateAvailable: true, action: "update" });
    expect(tool(worker, Provider.GROK)).toMatchObject({ updateAvailable: false, action: "install" });

    registryDown = true;
    const down = await gw.api.checkCliUpdates({ workerId: realId });
    registryDown = false;
    const codex = down.latest.find((l) => l.provider === Provider.CODEX)!;
    // The last known version stays; the error is shown, nothing blocks.
    expect(codex.version).toBe("0.170.0");
    expect(codex.error).toContain("503");
    await gw.api.checkCliUpdates({});
  });

  test("duplicate Claude updates follow the active install and keep its redacted log and result", async () => {
    const request = { workerId: realId, provider: Provider.CLAUDE };
    const installId = crypto.randomUUID();
    const started = await gw.api.installCli({ ...request, installId }, { timeoutMs: 4_000 });
    expect(started.started).toEqual([realId]);
    let worker;

    try {
      const active = await eventually(
        () => workerOf(realId),
        (w) => {
          const cli = tool(w, Provider.CLAUDE);

          return cli?.tool?.install?.installId === installId && cli.log.some((line) => line.includes("token=***"));
        },
        4_000,
      );

      expect(tool(active, Provider.CLAUDE)?.log.join("\n")).toContain("token=***");
      expect((await gw.api.installCli(request, { timeoutMs: 4_000 })).started).toEqual([]);
      await expect(
        gw.core.installCli(create(ui.InstallCliRequestSchema, { ...request, version: "1.2.0" })),
      ).rejects.toMatchObject({ code: Code.Aborted });
      const during = tool(await workerOf(realId), Provider.CLAUDE);
      expect(during?.tool?.install).toMatchObject({ installId, state: "running" });
      expect(during?.log.join("\n")).toContain("token=***");
    } finally {
      writeFileSync(join(home, "release-claude-install"), "");
      worker = await eventually(() => workerOf(realId), settled(Provider.CLAUDE), 30_000);
    }

    const claude = tool(worker, Provider.CLAUDE)!;
    expect(claude.tool).toMatchObject({
      version: "1.1.0",
      method: CliInstallMethod.NATIVE,
      install: { installId, state: "succeeded", targetVersion: "1.1.0", previousVersion: "1.0.0" },
    });
    expect(claude.updateAvailable).toBe(false);
    expect(claude.action).toBe("");
    const log = claude.log.join("\n");
    expect(log).toContain("successfully installed");
    expect(log).toContain("token=***");
    expect(log).not.toContain("supersecret");
    expect(log).not.toContain(LEAK);
    expect(log).toContain("key=[]");

    const staleTarget = await gw.api.installCli({ ...request, version: "1.0.0", upgradeOnly: true });
    expect(staleTarget.started).toEqual([]);
    expect(tool(await workerOf(realId), Provider.CLAUDE)?.tool).toMatchObject({
      version: "1.1.0",
      install: { installId, state: "succeeded" },
    });
  }, 50_000);

  test('Codex as an npm global package: "Update all" runs npm with the same prefix; workers without an update are left out', async () => {
    const started = await gw.api.installCli({ provider: Provider.CODEX, allWorkers: true });
    // The scripted laptop reported no CLIs: not a candidate.
    expect(started.started).toEqual([realId]);
    const worker = await eventually(() => workerOf(realId), settled(Provider.CODEX), 30_000);
    expect(tool(worker, Provider.CODEX)!.tool).toMatchObject({
      version: "0.170.0",
      method: CliInstallMethod.NPM,
      path: join(prefix, "bin/codex"),
      install: { state: "succeeded" },
    });
    expect(tool(worker, Provider.CODEX)!.log.join("\n")).toContain(`--prefix ${prefix}`);
  });

  test("a missing Grok installs with the official installer into the home directory", async () => {
    await gw.api.installCli({ workerId: realId, provider: Provider.GROK });
    const worker = await eventually(() => workerOf(realId), settled(Provider.GROK), 30_000);
    expect(tool(worker, Provider.GROK)!.tool).toMatchObject({
      version: "2.0.0",
      method: CliInstallMethod.NATIVE,
      path: join(home, ".grok/bin/grok"),
      install: { state: "succeeded" },
    });
  });

  test("a failed install reports the error and leaves the previous CLI in use", async () => {
    await gw.api.installCli({ workerId: realId, provider: Provider.CLAUDE, version: "6.6.6" });

    const worker = await eventually(
      () => workerOf(realId),
      (w) => tool(w, Provider.CLAUDE)?.tool?.install?.targetVersion === "6.6.6" && settled(Provider.CLAUDE)(w),
      30_000,
    );

    const claude = tool(worker, Provider.CLAUDE)!.tool!;
    expect(claude.install).toMatchObject({ state: "failed" });
    expect(claude.install!.error).toContain("1.1.0 is still in use");
    expect(claude.version).toBe("1.1.0");
    const run = Bun.spawnSync([join(home, ".local/bin/claude"), "--version"]);
    expect(run.stdout.toString()).toContain("1.1.0");
    expect(
      await failure(gw.api.installCli({ workerId: realId, provider: Provider.CLAUDE, version: "1.2.3; rm -rf ~" })),
    ).toContain("not a version");
  });

  test("Homebrew and container installs get no action, and the gateway refuses them", async () => {
    // Codex from a Homebrew Cellar (configured path).
    const cellar = join(root, "brew/Cellar/codex/0.170.0/bin/codex");
    sh(cellar, codexScript("0.170.0"));
    await gw.runtime.runPromise(
      GatewayStore.use((s) =>
        s.setWorkerConfig(
          realId,
          { claude: { enabled: false }, codex: { enabled: false, executablePath: cellar }, grok: { enabled: false } },
          gw.userId,
        ),
      ),
    );
    gw.core.link.pushConfig(realId, (await gw.runtime.runPromise(GatewayStore.use((s) => s.workerConfig(realId))))!);
    await gw.api.checkCliUpdates({ workerId: realId });

    const worker = await eventually(
      () => workerOf(realId),
      (w) => tool(w, Provider.CODEX)?.tool?.method === CliInstallMethod.HOMEBREW,
      20_000,
    );

    expect(tool(worker, Provider.CODEX)).toMatchObject({
      action: "",
      managedBy: "Homebrew",
      tool: { installable: false, manualCommand: "brew upgrade codex" },
    });

    const refused = await failure(
      gw.api.installCli({ workerId: realId, provider: Provider.CODEX, version: "0.171.0" }),
    );

    expect(refused).toContain("managed by Homebrew");
    expect(refused).toContain("brew upgrade codex");

    // A container worker reports its CLIs as part of the image; even a report claiming a recipe gets none.
    gw.worker.link.send({
      case: "cliTools",
      value: {
        os: "linux",
        arch: "x64",
        tools: [
          {
            provider: Provider.CLAUDE,
            method: CliInstallMethod.DOCKER,
            version: "1.0.0",
            path: "/usr/local/bin/claude",
            installable: true,
          },
        ],
      },
    });

    const laptop = await eventually(
      () => workerOf(gw.workerId),
      (w) => (w?.cliTools.length ?? 0) > 0,
    );

    expect(tool(laptop, Provider.CLAUDE)).toMatchObject({ action: "", managedBy: "the image" });
    expect(await failure(gw.api.installCli({ workerId: gw.workerId, provider: Provider.CLAUDE }))).toContain(
      "managed by the image",
    );
    expect(gw.worker.commands.some((c) => c.case === "installCli")).toBe(false);
  });

  test("a provider with running turns is refused until they finish", async () => {
    const laptop: ScriptedWorker = gw.worker;
    laptop.link.send({
      case: "cliTools",
      value: {
        os: "linux",
        arch: "x64",
        tools: [
          {
            provider: Provider.CODEX,
            method: CliInstallMethod.NPM,
            version: "0.164.0",
            path: "/home/test/.npm/bin/codex",
            installable: true,
          },
        ],
      },
    });
    await eventually(
      () => workerOf(gw.workerId),
      (w) => tool(w, Provider.CODEX)?.action === "update",
    );
    const projectId = (await gw.api.createProject({ name: "CLI" })).project!.id;

    const workspaceId = (
      await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo/cli", label: "" })
    ).workspace!.id;

    const thread = (
      await gw.api.createThread({
        projectId,
        workspaceId,
        title: "busy",
        provider: Provider.CODEX,
        permissionMode: PermissionMode.ASK,
        clientRequestId: "cli-busy",
      })
    ).thread!;

    laptop.holdTurns = true;
    await gw.api.sendMessage({ threadId: thread.id, text: "work", clientRequestId: "cli-m1" });

    const busy = await eventually(
      () => workerOf(gw.workerId),
      (w) => (tool(w, Provider.CODEX)?.runningTurns ?? 0) > 0,
    );

    expect(tool(busy, Provider.CODEX)!.blockedReason).toBe("Waiting for 1 running turn to finish");
    expect(await failure(gw.api.installCli({ workerId: gw.workerId, provider: Provider.CODEX }))).toContain(
      "1 running turn",
    );
    expect(laptop.commands.some((c) => c.case === "installCli")).toBe(false);

    const turnId = [...laptop.started.keys()].at(-1)!;
    laptop.finish(thread.id, turnId);
    await eventually(
      () => workerOf(gw.workerId),
      (w) => tool(w, Provider.CODEX)?.runningTurns === 0,
    );
    await gw.api.installCli({ workerId: gw.workerId, provider: Provider.CODEX });
    const sent = laptop.commands.find((c) => c.case === "installCli");
    expect(sent?.case === "installCli" && [sent.value.provider, sent.value.version]).toEqual([
      Provider.CODEX,
      "0.170.0",
    ]);
  });

  test("supported mise installations offer an update and send a single-worker install command", async () => {
    await reportCodex(CliInstallMethod.MISE, true);
    await gw.api.checkCliUpdates({ workerId: gw.workerId });
    expect(tool(await workerOf(gw.workerId), Provider.CODEX)).toMatchObject({
      action: "update",
      updateAvailable: true,
      blockedReason: "",
      managedBy: "",
    });
    const before = gw.worker.commands.length;
    expect((await gw.api.installCli({ workerId: gw.workerId, provider: Provider.CODEX })).started).toEqual([
      gw.workerId,
    ]);
    expect(gw.worker.commands.slice(before).filter((c) => c.case === "installCli")).toMatchObject([
      { case: "installCli", value: { provider: Provider.CODEX, version: "0.170.0" } },
    ]);

    const updated = await reportCodex(CliInstallMethod.MISE, true, "0.170.0");
    expect(tool(updated, Provider.CODEX)).toMatchObject({ action: "", updateAvailable: false, managedBy: "" });
  });

  test("Update all includes supported mise installations and leaves current workers alone", async () => {
    await reportCodex(CliInstallMethod.MISE, true);
    const before = gw.worker.commands.length;
    const started = await gw.api.installCli({ provider: Provider.CODEX, allWorkers: true });
    expect(started.started).toEqual([gw.workerId]);
    expect(started.skipped).toEqual([]);
    expect(gw.worker.commands.slice(before).filter((c) => c.case === "installCli")).toMatchObject([
      { case: "installCli", value: { provider: Provider.CODEX, version: "0.170.0" } },
    ]);
    await reportCodex(CliInstallMethod.MISE, true, "0.170.0");
    expect((await gw.api.installCli({ provider: Provider.CODEX, allWorkers: true })).started).toEqual([]);
  });

  test("older workers keep the mise manual fallback and are refused by single and bulk updates", async () => {
    const worker = await reportCodex(CliInstallMethod.MISE, false);
    expect(tool(worker, Provider.CODEX)).toMatchObject({
      action: "",
      updateAvailable: true,
      managedBy: "mise",
      tool: { installable: false, manualCommand: "mise upgrade npm:@openai/codex" },
    });
    const before = gw.worker.commands.length;
    const refused = await failure(gw.api.installCli({ workerId: gw.workerId, provider: Provider.CODEX }));
    expect(refused).toContain("managed by mise");
    expect(refused).toContain("mise upgrade npm:@openai/codex");
    const bulk = await gw.api.installCli({ provider: Provider.CODEX, allWorkers: true });
    expect(bulk.started).toEqual([]);
    expect(bulk.skipped).toHaveLength(1);
    expect(bulk.skipped[0]).toContain("managed by mise");
    expect(bulk.skipped[0]).toContain("mise upgrade npm:@openai/codex");
    expect(gw.worker.commands.slice(before).filter((c) => c.case === "installCli")).toEqual([]);
  });

  test("other external managers remain blocked even when the worker claims an install recipe", async () => {
    const before = gw.worker.commands.length;

    for (const [method, label] of [
      [CliInstallMethod.HOMEBREW, "Homebrew"],
      [CliInstallMethod.ASDF, "asdf"],
      [CliInstallMethod.YARN, "Yarn"],
      [CliInstallMethod.DOCKER, "the image"],
      [CliInstallMethod.OTHER, ""],
    ] as const) {
      const worker = await reportCodex(method, true);
      expect(tool(worker, Provider.CODEX)).toMatchObject({ action: "", managedBy: label });
      const refused = await failure(gw.api.installCli({ workerId: gw.workerId, provider: Provider.CODEX }));
      expect(refused).toContain(label ? `managed by ${label}` : "cannot be installed from Canopy");
    }

    expect(gw.worker.commands.slice(before).filter((c) => c.case === "installCli")).toEqual([]);
  });

  test("another owner's worker cannot be touched", async () => {
    const other = await gw.runtime.runPromise(GatewayStore.use((s) => s.ensureUser("other@localhost", "Other")));

    const theirs = await gw.runtime.runPromise(
      GatewayStore.use((s) => s.addWorker({ name: "theirs", ownerUserId: other })),
    );

    expect(await workerOf(theirs.workerId)).toBeUndefined();
    expect(
      await failure(gw.api.installCli({ workerId: theirs.workerId, provider: Provider.CLAUDE, version: "1.1.0" })),
    ).toContain("worker not found");
    expect(await failure(gw.api.checkCliUpdates({ workerId: theirs.workerId }))).toContain("worker not found");

    // Every install the owner started is audited; none on the other owner's worker.
    const audit = await gw.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql<{ target_id: string }>`SELECT target_id FROM audit_log WHERE action = 'worker.cli.install'`;
      }),
    );

    expect(audit.length).toBe(7);
    expect(audit.map((a) => a.target_id)).not.toContain(theirs.workerId);
    expect(readFileSync(join(home, ".local/bin/claude"), "utf8")).toContain('V="1.1.0"');
  });

  test("the last connection's unfinished Claude install cannot block a restarted worker", async () => {
    const { workerId, credential } = await gw.addWorker("restarting Claude worker");
    const options = { hello: { capabilities: ["cli_install"] } };
    const before = await gw.connect(workerId, credential, undefined, options);
    before.link.send({
      case: "cliTools",
      value: {
        tools: [
          {
            provider: Provider.CLAUDE,
            method: CliInstallMethod.NATIVE,
            installable: true,
            version: "1.1.0",
            install: {
              installId: crypto.randomUUID(),
              state: "running",
              previousVersion: "1.0.0",
              targetVersion: "1.1.0",
            },
          },
        ],
      },
    });
    await eventually(
      () => workerOf(workerId),
      (w) => tool(w, Provider.CLAUDE)?.tool?.install?.state === "running",
    );
    before.link.close();
    await eventually(
      () => workerOf(workerId),
      (w) => w?.online === false,
    );

    const restarted = await gw.connect(workerId, credential, undefined, options);

    const worker = await eventually(
      () => workerOf(workerId),
      (w) => w?.online === true,
    );

    const cli = tool(worker, Provider.CLAUDE)?.tool;
    expect(cli?.version).toBe("1.0.0");
    expect(cli?.install).toBeUndefined();

    const installId = crypto.randomUUID();
    const request = { workerId, provider: Provider.CLAUDE, version: "1.1.0", installId };
    await expect(
      gw.core.installCli(create(ui.InstallCliRequestSchema, { ...request, upgradeOnly: true })),
    ).rejects.toMatchObject({ code: Code.FailedPrecondition });
    expect(restarted.commands.filter((command) => command.case === "installCli")).toHaveLength(0);
    expect((await gw.api.installCli(request)).started).toEqual([workerId]);
    expect(restarted.commands.filter((command) => command.case === "installCli")).toMatchObject([
      { value: { provider: Provider.CLAUDE, version: "1.1.0", installId } },
    ]);
  });
  test("Antigravity selects the worker platform manifest and requires a compatible worker before sending its native update", async () => {
    const reported = {
      provider: Provider.ANTIGRAVITY,
      method: CliInstallMethod.NATIVE,
      version: "1.0.0",
      installable: true,
    };

    gw.worker.link.send({ case: "cliTools", value: { os: "linux", arch: "x64", tools: [reported] } });

    const older = await eventually(
      () => workerOf(gw.workerId),
      (w) => !!tool(w, Provider.ANTIGRAVITY)?.tool,
    );

    expect(tool(older, Provider.ANTIGRAVITY)?.blockedReason).toContain("Update this worker");
    const request = { workerId: gw.workerId, provider: Provider.ANTIGRAVITY };
    expect(await failure(gw.api.installCli(request))).toContain("Update this worker");
    expect(gw.worker.commands.some((c) => c.case === "installCli" && c.value.provider === Provider.ANTIGRAVITY)).toBe(
      false,
    );
    const { workerId, credential } = await gw.addWorker("Musl worker");

    const worker = await gw.connect(workerId, credential, undefined, {
      hello: { capabilities: ["cli_install", ACP_CLI_UPDATES_CAPABILITY] },
    });

    worker.link.send({ case: "cliTools", value: { os: "linux", arch: "arm64", linuxMusl: true, tools: [reported] } });

    const view = await eventually(
      () => workerOf(workerId),
      (w) => tool(w, Provider.ANTIGRAVITY)?.latest?.version === "1.6.0",
    );

    expect(tool(view, Provider.ANTIGRAVITY)).toMatchObject({
      action: "update",
      blockedReason: "",
      latest: { version: "1.6.0" },
    });
    expect((await gw.api.installCli({ ...request, workerId })).started).toEqual([workerId]);
    expect(worker.commands.filter((c) => c.case === "installCli")).toMatchObject([
      { value: { provider: Provider.ANTIGRAVITY, toolId: "", version: "1.6.0" } },
    ]);
  });
  test("only the assigned owner can update a verified uv installation at an absolute path", async () => {
    const { worker, workerId } = await addAcpWorker("Private uv");
    const path = "/private/uv/mistral-vibe/bin/vibe-acp";
    const id = "private-vibe";
    await gw.api.saveProviderInstance({
      create: true,
      harness: Provider.ACP,
      id,
      label: "Pi",
      kind: ProviderProfileKind.NATIVE,
      runtime: { binaryPath: path },
      workerIds: [workerId],
    });

    const assigned = await eventually(
      () => workerOf(workerId),
      (w) => w?.providerInstances.some((i) => i.id === id && i.status?.synced) === true,
    );

    expect(assigned?.providerInstances.find((i) => i.id === id)?.agentId).toBe("");

    const report = {
      provider: Provider.ACP,
      toolId: id,
      agentId: "mistral-vibe",
      label: "Pi",
      method: CliInstallMethod.UV,
      installable: true,
      path,
      version: "1.2.0",
      latestVersion: "1.3.0",
      updateSource: "c".repeat(64),
    };

    worker.link.send({ case: "cliTools", value: { tools: [report], configVersion: assigned!.configVersion } });

    const view = await eventually(
      () => workerOf(workerId),
      (w) => w?.providerInstances.find((i) => i.id === id)?.agentId === "mistral-vibe",
    );

    expect(view?.providerInstances.find((i) => i.id === id)?.agentId).toBe("mistral-vibe");
    expect(view?.cliTools.find((i) => i.tool?.toolId === id)?.action).toBe("update");
    expect((await gw.api.listProviderInstances({})).instances.find((i) => i.id === id)?.agentId).toBe("mistral-vibe");
    const req = { workerId, provider: Provider.ACP, toolId: id, expectedSource: report.updateSource };
    expect((await gw.api.installCli(req)).started).toEqual([workerId]);
    expect(worker.commands.findLast((c) => c.case === "installCli")).toMatchObject({
      value: { toolId: id, expectedSource: report.updateSource, version: "1.3.0" },
    });
    // The last live and durable reports still contain this private installation after reassignment.
    await gw.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE workers SET owner_user_id=NULL WHERE id=${workerId}::uuid`;
      }),
    );
    const shared = await workerOf(workerId);
    expect(shared?.owned).toBe(false);
    expect(shared?.cliTools.map((i) => i.tool?.path)).not.toContain(path);
    expect(shared?.cliTools.some((i) => i.tool?.provider === Provider.ACP)).toBe(false);
    expect(await failure(gw.api.installCli(req))).toContain("worker not found");
    expect(worker.commands.filter((c) => c.case === "installCli")).toHaveLength(1);
  });

  test("ACP installs validate registry pins and Pi component versions before dispatch, while npm accepts a pinned prerelease", async () => {
    const { worker, workerId } = await addAcpWorker("ACP version pins");

    const pins = [
      {
        toolId: "managed-pi",
        agentId: "pi",
        version: "2.0.0+pi.3.0.0",
        method: CliInstallMethod.ACP_REGISTRY,
        path: "/agents/pi",
      },
      {
        toolId: "managed-opencode",
        agentId: "opencode",
        version: "1.0.0",
        method: CliInstallMethod.ACP_REGISTRY,
        path: "/agents/opencode",
      },
      { toolId: "npm-opencode", agentId: "opencode", version: "1.0.0", method: CliInstallMethod.NPM, path: "opencode" },
    ];

    for (const pin of pins)
      await gw.api.saveProviderInstance({
        create: true,
        harness: Provider.ACP,
        id: pin.toolId,
        label: pin.toolId,
        kind: ProviderProfileKind.NATIVE,
        runtime: { binaryPath: pin.path, launchArgs: pin.method === CliInstallMethod.NPM ? ["acp"] : [] },
        workerIds: [workerId],
      });

    const assigned = await eventually(
      () => workerOf(workerId),
      (w) =>
        !!w &&
        w.appliedVersion === w.configVersion &&
        pins.every((pin) => w.providerInstances.some((i) => i.id === pin.toolId && i.enabled)),
    );

    worker.link.send({
      case: "cliTools",
      value: {
        configVersion: assigned!.configVersion,
        tools: pins.map((pin) => ({
          ...pin,
          provider: Provider.ACP,
          installable: true,
          updateSource: "source-" + pin.toolId,
        })),
      },
    });

    const reported = await eventually(
      () => workerOf(workerId),
      (w) => w?.cliTools.length === 3,
    );

    expect(reported?.cliTools.map((i) => i.tool?.toolId)).toEqual(pins.map((pin) => pin.toolId));

    const install = (toolId: string, version: string, upgradeOnly = false) =>
      gw.api.installCli({
        workerId,
        provider: Provider.ACP,
        toolId,
        expectedSource: "source-" + toolId,
        version,
        upgradeOnly,
      });

    for (const version of ["3.0.0+pi.2.0.0", "1.0.0+pi.4.0.0"])
      expect(await failure(install("managed-pi", version, true))).toContain("both the adapter and engine");
    expect(await failure(install("managed-pi", "1.0.0+pi.2.0.0"))).toContain("both the adapter and engine");
    expect(await failure(install("managed-pi", "3.0.0"))).toContain("valid release version");
    expect(await failure(install("managed-opencode", "2.0.0-rc.1"))).toContain("valid release version");
    expect(worker.commands.filter((c) => c.case === "installCli")).toHaveLength(0);

    worker.handlers.set("installCli", (value, reply) => {
      if (value.$typeName !== "canopy.worker.v1.InstallCli") throw new Error("Expected InstallCli");

      if (value.toolId === "managed-pi") return reply(false, { errorCode: "CLI_ALREADY_CURRENT" });
      reply(true);
    });

    for (const version of ["2.0.0+pi.3.0.0", "2.0.0+pi.2.0.0"])
      expect((await install("managed-pi", version, true)).started).toEqual([]);
    expect((await install("npm-opencode", "2.0.0-rc.1")).started).toEqual([workerId]);
    expect(worker.commands.filter((c) => c.case === "installCli")).toMatchObject([
      { value: { toolId: "managed-pi", version: "2.0.0+pi.3.0.0", upgradeOnly: true } },
      { value: { toolId: "managed-pi", version: "2.0.0+pi.2.0.0", upgradeOnly: true } },
      { value: { toolId: "npm-opencode", version: "2.0.0-rc.1" } },
    ]);
  });
});
