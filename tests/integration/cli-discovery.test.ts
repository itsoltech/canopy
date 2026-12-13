/**
 * Agent CLI discovery across package managers (docs/provider-cli.md, "Wykrywanie"): throwaway homes with fake
 * executables laid out the way Bun, Volta, npm (prefix from ~/.npmrc), pnpm and Homebrew lay them out, a JS shim that
 * needs node, a broken symlink, and a fake login shell that prints noise. The worker's real modules find, probe and
 * classify them; the CLI report and the applied configuration must agree. Nothing real is installed or run.
 */
import { beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { CliInstallMethod, InstallCliSchema, Provider, WorkerConfigSchema } from "@canopy/contracts";
import { processGovernor } from "@canopy/process-governor";
import { tempDir } from "@canopy/testing";
import { checkAntigravityTarget } from "../../apps/worker/src/cli-tools/antigravity-install.ts";
import { CLIS, deviceCliProbe, discoverCli, type CliProbe } from "../../apps/worker/src/cli-tools/discovery.ts";
import { CliTools } from "../../apps/worker/src/cli-tools/index.ts";
import { withNodeOnPath } from "../../apps/worker/src/cli-tools/locations.ts";
import { classify } from "../../apps/worker/src/cli-tools/managers.ts";
import { planRecipe } from "../../apps/worker/src/cli-tools/recipes.ts";
import { mergeShellEnv, readShellEnv } from "../../apps/worker/src/cli-tools/shell-env.ts";
import { applyWorkerConfig, prepareSystemProbe } from "../../apps/worker/src/config/remote.ts";
import { resolveProfiles } from "../../apps/worker/src/providers/profiles.ts";
import { eventually } from "./support/gateway.ts";

const root = tempDir("canopy-cli-discovery-");
const codex = CLIS.find((c) => c.name === "codex")!;
const grok = CLIS.find((c) => c.name === "grok")!;
const antigravity = CLIS.find((c) => c.name === "antigravity")!;
let homes = 0;

const file = (path: string, body: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, body);
  chmodSync(path, 0o755);
};

const link = (target: string, path: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  symlinkSync(target, path);
};

const fakeCli = (version: string) => `#!/bin/sh\necho "codex-cli ${version}"\n`;

/** A fresh home; PATH holds only `path` (no system directories, so no real CLI or node is found). */
function device(path: string[] = [], extra: Record<string, string> = {}) {
  const home = join(root, `home-${++homes}`);
  mkdirSync(home, { recursive: true });
  const env = { HOME: home, PATH: path.map((p) => p.replace("~", home)).join(":"), ...extra };
  const probe = (): CliProbe => deviceCliProbe({ platform: "linux", home, docker: false, env: () => env });

  return { home, env, probe };
}

const recipeOf = (found: Awaited<ReturnType<typeof discoverCli>>, probe: CliProbe) =>
  planRecipe(found, "latest", { platform: "linux", home: probe.home, env: probe.env ?? {}, which: probe.which });

beforeEach(() => processGovernor.invalidate());

describe("native Windows CLI updates", () => {
  const home = "C:/Users/Example User";
  const local = `${home}/AppData/Local`;
  const launcher = `${local}/Programs/OpenAI/Codex/bin/codex.exe`;
  const release = `${home}/.codex/packages/standalone/releases/0.169.0-x86_64-pc-windows-msvc/bin/codex.exe`;
  const flatRelease = `${home}/.codex/packages/standalone/releases/0.169.0-aarch64-pc-windows-msvc/codex.exe`;
  const claudePath = `${home}/.local/bin/claude.exe`;

  const probeFor = (path: string, resolvedPath: string, line: string): CliProbe => ({
    platform: "win32",
    home,
    docker: false,
    env: { LOCALAPPDATA: local },
    locate: () => [{ path, broken: false }],
    which: () => null,
    realpath: () => resolvedPath,
    version: async () => ({ line }),
  });

  test("offers the native Claude updater for the Windows user install", async () => {
    const claude = CLIS.find((spec) => spec.name === "claude")!;
    const probe = probeFor(claudePath, claudePath.toUpperCase().replaceAll("/", "\\"), "2.1.326 (Claude Code)");
    const found = await discoverCli(claude, undefined, probe);

    expect(found).toMatchObject({ method: CliInstallMethod.NATIVE, version: "2.1.326" });
    expect(planRecipe(found, "2.1.327", probe).recipe).toEqual({
      kind: "run",
      argv: [claudePath, "install", "2.1.327"],
    });
  });

  test.each([
    ["package", release],
    ["package with a custom directory name", release.replace("0.169.0-x86_64-pc-windows-msvc", "custom")],
    ["platform archive", flatRelease],
  ] as const)("updates the Codex standalone launcher from a %s to the requested release", async (_, resolved) => {
    const probe = probeFor(launcher, resolved, "codex-cli 0.169.0");
    const found = await discoverCli(codex, undefined, probe);

    expect(found).toMatchObject({ method: CliInstallMethod.NATIVE, version: "0.169.0" });
    expect(planRecipe(found, "0.170.0", probe).recipe).toEqual({
      kind: "script",
      shell: "powershell",
      url: "https://chatgpt.com/codex/install.ps1",
      args: ["-Release", "0.170.0"],
    });
  });

  test("leaves a copied Codex binary and a directly selected release unmanaged", async () => {
    for (const [path, resolved] of [
      [launcher, launcher],
      [release, release],
      [flatRelease, flatRelease],
      [launcher, flatRelease.replace("aarch64-pc-windows-msvc", "backup")],
    ] as const) {
      const probe = probeFor(path, resolved, "codex-cli 0.169.0");
      const found = await discoverCli(codex, undefined, probe);

      expect(found.method).toBe(CliInstallMethod.OTHER);
      expect(planRecipe(found, "0.170.0", probe).recipe).toBeUndefined();
    }
  });
});

describe("agent CLIs from any package manager", () => {
  test("installs agy from Google and updates only the selected native binary in place", async () => {
    const { home, probe } = device();
    const native = join(home, ".local", "bin", "agy");
    const custom = join(home, "custom", "agent");
    // The unrelated Antigravity IDE launcher must never be chosen for ACP.
    file(join(home, ".local", "bin", "antigravity"), "#!/bin/sh\nexit 1\n");
    const missing = await discoverCli(antigravity, undefined, probe());
    expect(missing).toMatchObject({ path: "", method: CliInstallMethod.NOT_INSTALLED });
    expect(planRecipe(missing, "latest", probe())).toMatchObject({
      recipe: { kind: "script", url: "https://antigravity.google/cli/install.sh", args: [] },
    });
    expect(
      planRecipe(missing, "latest", {
        ...probe(),
        platform: "win32",
        env: { LOCALAPPDATA: join(home, "AppData/Local") },
      }).recipe,
    ).toEqual({
      kind: "script",
      shell: "powershell",
      url: "https://antigravity.google/cli/install.ps1",
      args: [],
    });

    file(
      native,
      '#!/bin/sh\n[ "$1" = "--version" ] && [ "$AGY_CLI_DISABLE_AUTO_UPDATE" = "true" ] && echo "agy 1.5.16"\n',
    );
    file(custom, '#!/bin/sh\n[ "$1" = "--version" ] && echo "agy 1.5.17"\n');
    const found = await discoverCli(antigravity, undefined, probe());
    expect(found).toMatchObject({ path: native, version: "1.5.16", method: CliInstallMethod.OTHER });
    expect(planRecipe(found, "1.5.18", probe()).recipe).toBeUndefined();
    const wire = create(WorkerConfigSchema, { antigravity: { enabled: true, executablePath: custom } });
    const applied = applyWorkerConfig(wire, await prepareSystemProbe(wire, probe()));

    if (!applied.applied) throw new Error("expected applied");
    expect(applied.config.antigravity).toMatchObject({ enabled: true, executable: custom, version: "1.5.17" });

    const nativeMarker = "antigravity-cli-auto-updater-974169037036.us-central1.run.app\0AGY_CLI_DISABLE_AUTO_UPDATE";
    writeFileSync(native, Buffer.concat([Buffer.from("7f454c46", "hex"), Buffer.from(nativeMarker)]));

    const discoverSelected = () =>
      discoverCli(antigravity, native, { ...probe(), version: async () => ({ line: "1.5.20" }) });

    const selected = await discoverSelected();
    expect(planRecipe(selected, "1.5.21", probe()).recipe).toEqual({ kind: "run", argv: [native, "update"] });
    await expect(
      checkAntigravityTarget(selected, "latest", probe(), () => discoverCli(antigravity, custom, probe())),
    ).rejects.toThrow("selection changed");
    file(native, "#!/bin/sh\nexit 1\n");
    await expect(checkAntigravityTarget(selected, "latest", probe(), discoverSelected)).rejects.toThrow(
      "installation changed",
    );
  });

  test("bun: found in ~/.bun/bin when PATH lacks it, updated with bun add -g", async () => {
    const { home, probe } = device();
    file(join(home, ".bun/install/global/node_modules/@openai/codex/bin/codex.js"), fakeCli("0.166.0"));
    link(join(home, ".bun/install/global/node_modules/@openai/codex/bin/codex.js"), join(home, ".bun/bin/codex"));
    file(join(home, ".bun/bin/bun"), "#!/bin/sh\n");

    const found = await discoverCli(codex, undefined, probe());
    expect(found).toMatchObject({
      path: join(home, ".bun/bin/codex"),
      method: CliInstallMethod.BUN,
      version: "0.166.0",
    });
    expect(recipeOf(found, probe()).recipe).toEqual({
      kind: "run",
      argv: [join(home, ".bun/bin/bun"), "add", "--global", "@openai/codex@latest"],
    });
  });

  test("a stale Homebrew copy first on PATH loses to a working bun copy, and is listed with its error", async () => {
    const { home, probe } = device(["~/homebrew/bin"]);
    file(
      join(home, "homebrew/Caskroom/codex/0.100.0/codex"),
      '#!/bin/sh\necho "dyld: Library not loaded" >&2\nexit 134\n',
    );
    link(join(home, "homebrew/Caskroom/codex/0.100.0/codex"), join(home, "homebrew/bin/codex"));
    file(join(home, ".bun/install/global/node_modules/@openai/codex/bin/codex.js"), fakeCli("0.166.0"));
    link(join(home, ".bun/install/global/node_modules/@openai/codex/bin/codex.js"), join(home, ".bun/bin/codex"));

    const found = await discoverCli(codex, undefined, probe());
    expect(found).toMatchObject({
      path: join(home, ".bun/bin/codex"),
      method: CliInstallMethod.BUN,
      version: "0.166.0",
    });
    expect(found.versionError).toBeUndefined();
    expect(found.alternatives).toEqual([
      {
        path: join(home, "homebrew/bin/codex"),
        resolvedPath: join(home, "homebrew/Caskroom/codex/0.100.0/codex"),
        method: CliInstallMethod.HOMEBREW,
        version: "",
        problem: "dyld: Library not loaded",
      },
    ]);
  });

  test("Volta: a volta-shim link is Volta's, updated with volta install", async () => {
    const { home, probe } = device(["~/.volta/bin"]);
    file(join(home, ".volta/bin/volta-shim"), fakeCli("0.165.0"));
    link(join(home, ".volta/bin/volta-shim"), join(home, ".volta/bin/codex"));
    file(join(home, ".volta/bin/volta"), "#!/bin/sh\n");

    const found = await discoverCli(codex, undefined, probe());
    expect(found).toMatchObject({ method: CliInstallMethod.VOLTA, version: "0.165.0" });
    expect(recipeOf(found, probe()).recipe).toEqual({
      kind: "run",
      argv: [join(home, ".volta/bin/volta"), "install", "@openai/codex@latest"],
    });
  });

  test("npm: the global prefix from ~/.npmrc is searched and updated with its own npm", async () => {
    const { home, probe } = device();
    writeFileSync(join(home, ".npmrc"), "fund=false\nprefix = ~/npm-prefix\n");
    file(join(home, "npm-prefix/lib/node_modules/@openai/codex/bin/codex.js"), fakeCli("0.164.0"));
    link(join(home, "npm-prefix/lib/node_modules/@openai/codex/bin/codex.js"), join(home, "npm-prefix/bin/codex"));
    file(join(home, "npm-prefix/bin/npm"), "#!/bin/sh\n");

    const found = await discoverCli(codex, undefined, probe());
    expect(found).toMatchObject({ method: CliInstallMethod.NPM, owner: join(home, "npm-prefix"), version: "0.164.0" });
    expect(recipeOf(found, probe()).recipe).toEqual({
      kind: "run",
      argv: [
        join(home, "npm-prefix/bin/npm"),
        "install",
        "--global",
        "--prefix",
        join(home, "npm-prefix"),
        "--no-fund",
        "--no-audit",
        "@openai/codex@latest",
      ],
    });
  });

  test("npm under Homebrew's prefix is npm's, not Homebrew's", () => {
    const real = "/opt/homebrew/lib/node_modules/@openai/codex/bin/codex.js";
    expect(classify(codex, "/opt/homebrew/bin/codex", real, { home: "/Users/a" })).toEqual({
      method: CliInstallMethod.NPM,
      owner: "/opt/homebrew",
    });
    expect(
      classify(codex, "/opt/homebrew/bin/codex", "/opt/homebrew/Caskroom/codex/0.1.0/codex", { home: "/Users/a" }),
    ).toEqual({ method: CliInstallMethod.HOMEBREW, owner: "--cask codex" });
  });

  test("pnpm: a script shim in $PNPM_HOME is pnpm's, updated with pnpm add -g", async () => {
    const { home, probe } = device();
    const pnpmHome = join(home, ".local/share/pnpm");
    file(
      join(pnpmHome, "codex"),
      `#!/bin/sh\nbasedir=$(dirname "$0")\n# exec node "$basedir/global/5/node_modules/@openai/codex/bin/codex.js"\necho "codex-cli 0.166.0"\n`,
    );
    file(join(pnpmHome, "pnpm"), "#!/bin/sh\n");

    const found = await discoverCli(codex, undefined, probe());
    expect(found).toMatchObject({ path: join(pnpmHome, "codex"), method: CliInstallMethod.PNPM, version: "0.166.0" });
    expect(recipeOf(found, probe()).recipe).toEqual({
      kind: "run",
      argv: [join(pnpmHome, "pnpm"), "add", "--global", "@openai/codex@latest"],
    });
  });

  test("a JS shim without node says why; with node from Volta appended to PATH it runs", async () => {
    const { home, env, probe } = device();
    const shim = join(home, ".bun/install/global/node_modules/@openai/codex/bin/codex.js");
    file(shim, "#!/usr/bin/env node\nconsole.log('codex-cli 0.166.0')\n");
    link(shim, join(home, ".bun/bin/codex"));

    const broken = await discoverCli(codex, undefined, probe());
    expect(broken).toMatchObject({ path: join(home, ".bun/bin/codex"), method: CliInstallMethod.BUN, version: "" });
    expect(broken.versionError).toContain("node");

    file(join(home, ".volta/bin/node"), '#!/bin/sh\necho "codex-cli 0.166.0"\n');
    env.PATH = withNodeOnPath({ platform: "linux", home, env }) ?? env.PATH;
    expect(env.PATH).toEndWith(join(home, ".volta/bin"));
    processGovernor.invalidate();

    const fixed = await discoverCli(codex, undefined, probe());
    expect(fixed.version).toBe("0.166.0");
    expect(fixed.versionError).toBeUndefined();
  });

  test("a broken symlink is not an install; it is named in the details", async () => {
    const { home, probe } = device();
    link(join(home, ".grok/downloads/grok-1.0.0"), join(home, ".local/bin/grok"));

    const found = await discoverCli(grok, undefined, probe());
    expect(found).toMatchObject({ method: CliInstallMethod.NOT_INSTALLED, path: "", version: "" });
    expect(found.detail).toBe(`${join(home, ".local/bin/grok")} points to a missing file`);
    expect(found.alternatives?.[0]).toMatchObject({
      path: join(home, ".local/bin/grok"),
      problem: "points to a missing file",
    });
  });
});

describe("login shell environment", () => {
  test("PATH and package-manager variables come through startup noise; secrets stay out of the shell", async () => {
    const { home } = device();
    const shell = join(home, "fake-shell");
    file(
      shell,
      [
        "#!/bin/sh",
        'echo "Last login: Mon on ttys001"',
        "printf '\\033[1m❯ prompt\\033[0m\\n'",
        'echo "${FAKE_API_KEY:-none}" > "$HOME/seen"',
        'PATH="$HOME/.bun/bin:$HOME/.volta/bin:/usr/bin:/bin"; export PATH',
        'VOLTA_HOME="$HOME/.volta"; BUN_INSTALL="$HOME/.bun"; export VOLTA_HOME BUN_INSTALL',
        'NVM_BIN="line one\nPATH=/evil"; export NVM_BIN',
        'test "$1 $2 $3" = "-l -i -c" || exit 9',
        '/bin/sh -c "$4"',
        'echo "bye from .zlogout"',
      ].join("\n"),
    );

    const result = await readShellEnv({
      env: { SHELL: shell, HOME: home, PATH: "/usr/bin:/bin", FAKE_API_KEY: "sk-test-0123456789", VOLTA_HOME: "/mine" },
      platform: "linux",
    });

    if (!result.ok) throw new Error(result.reason);
    expect(result.vars["PATH"]).toBe(`${home}/.bun/bin:${home}/.volta/bin:/usr/bin:/bin`);
    expect(result.vars["BUN_INSTALL"]).toBe(`${home}/.bun`);
    // A multi-line value stays one value.
    expect(result.vars["NVM_BIN"]).toBe("line one\nPATH=/evil");
    expect(result.vars["FAKE_API_KEY"]).toBeUndefined();
    expect(readFileSync(join(home, "seen"), "utf8").trim()).toBe("none");

    const merged = mergeShellEnv({ PATH: "/usr/sbin:/usr/bin", VOLTA_HOME: "/mine" }, result.vars);
    expect(merged["PATH"]).toBe(`${home}/.bun/bin:${home}/.volta/bin:/usr/bin:/bin:/usr/sbin`);
    // The worker's own value wins over the shell's.
    expect(merged["VOLTA_HOME"]).toBe("/mine");
    expect(merged["BUN_INSTALL"]).toBe(`${home}/.bun`);
  });

  test("a slow shell times out and leaves the environment as it was; no $SHELL means no lookup", async () => {
    const { home } = device();
    const shell = join(home, "slow-shell");
    file(shell, "#!/bin/sh\nexec sleep 5\n");
    const started = Date.now();
    const slow = await readShellEnv({ env: { SHELL: shell, HOME: home }, platform: "linux", timeoutMs: 300 });
    expect(slow.ok).toBe(false);
    expect(Date.now() - started).toBeLessThan(4_000);
    expect(await readShellEnv({ env: { HOME: home }, platform: "linux" })).toEqual({
      ok: false,
      reason: "no login shell",
    });
  });
});

describe("one source of truth", () => {
  test("an absolute ACP executable identifies the installed package only when its declared entry point matches", async () => {
    const { home, probe } = device(["~/global/bin"]);
    const selected = join(home, "global/bin/opencode");
    const unrelated = join(home, "custom/bin/opencode");

    const setPackage = (name: string) => {
      const pkg = join(home, "global/lib/node_modules", name);
      file(join(pkg, "package.json"), JSON.stringify({ name, version: "1.2.3", bin: { opencode: "./cli.js" } }));
      file(join(pkg, "cli.js"), "#!/bin/sh\nexit 1\n");

      if (existsSync(selected)) unlinkSync(selected);
      link(join(pkg, "cli.js"), selected);
    };

    setPackage("@opencode/cli");
    file(join(home, "global/bin/npm"), "#!/bin/sh\nexit 1\n");
    file(unrelated, "#!/bin/sh\nexit 1\n");
    const versionProbes: string[] = [];

    const tools = new CliTools({
      dataDir: home,
      probe: {
        ...probe(),
        locate: () => [],
        version: async (path) => {
          versionProbes.push(path);

          return { line: "Unrelated program 1.2.3" };
        },
      },
      configured: () => ({}),
      busy: () => 0,
      send: () => {},
      progress: () => {},
      installed: async () => {},
      log: () => {},
    });

    tools.configure(
      4n,
      resolveProfiles(
        [
          { id: "recognized", executablePath: selected },
          { id: "unrelated", executablePath: unrelated },
        ].map(({ id, executablePath }) => ({
          id,
          kind: "native",
          providers: ["acp"],
          runtime: { executablePath, launchArgs: ["acp"] },
        })),
        ["acp"],
      ),
      0,
    );

    try {
      const report = await tools.report();
      const recognized = report.tools?.find((entry) => entry.toolId === "recognized");
      expect(recognized).toMatchObject({
        path: selected,
        method: CliInstallMethod.NPM,
        agentId: "opencode",
        version: "1.2.3",
        installable: true,
        updateSource: expect.stringMatching(/^[0-9a-f]{64}$/),
        installResource: expect.stringMatching(/^prefix:[0-9a-f]{64}$/),
      });

      if (!recognized?.updateSource) throw new Error("Missing OpenCode package source");
      setPackage("opencode-ai");
      await expect(
        tools.start(
          create(InstallCliSchema, {
            provider: Provider.ACP,
            toolId: "recognized",
            installId: crypto.randomUUID(),
            expectedSource: recognized.updateSource,
            version: "2.0.0",
          }),
        ),
      ).rejects.toMatchObject({ code: "CLI_SOURCE_CHANGED" });
      const switched = (await tools.report()).tools?.find((entry) => entry.toolId === "recognized");
      expect(switched).toMatchObject({ agentId: "opencode", version: "1.2.3", installable: true });
      expect(switched?.updateSource).not.toBe(recognized.updateSource);
      expect(report.tools?.find((entry) => entry.toolId === "unrelated")).toMatchObject({
        path: unrelated,
        method: CliInstallMethod.OTHER,
        agentId: "",
        version: "",
        installable: false,
        updateSource: "",
      });
      expect(versionProbes).toEqual([]);
    } finally {
      await tools.close();
    }
  });

  test.each([false, true])("real worker installers share only equal npm prefixes (shared=%s)", async (shared) => {
    const { home, env, probe } = device();
    const configured: Partial<Record<"claude" | "codex" | "grok", string>> = {};

    for (const name of ["claude", "codex"] as const) {
      const prefix = join(home, shared ? "global" : name);
      const pkg = name === "claude" ? "@anthropic-ai/claude-code" : "@openai/codex";
      const executable = join(prefix, "lib/node_modules", pkg, "bin", name);
      file(executable, "#!/bin/sh\necho 1.0.0\n");
      configured[name] = join(prefix, "bin", name);
      link(executable, configured[name]);
      file(join(home, `new-${name}`), "#!/bin/sh\necho 2.0.0\n");
      file(
        join(prefix, "bin/npm"),
        `#!/bin/sh
set -e
for arg in "$@"; do case "$arg" in @anthropic-ai/*) name=claude;; @openai/*) name=codex;; esac; done
if [ "$name" = codex ] && [ ! -e "$HOME/release-claude" ]; then echo overlap > "$HOME/overlap"; fi
echo started > "$HOME/$name-started"
while [ ! -e "$HOME/release-$name" ]; do /bin/sleep 0.01; done
case "$name" in claude) pkg=@anthropic-ai/claude-code;; codex) pkg=@openai/codex;; esac
prefix="$2"
for arg in "$@"; do if [ "$previous" = --prefix ]; then prefix="$arg"; fi; previous="$arg"; done
# Publish atomically: report probes may still be executing the previous file.
/bin/cp "$HOME/new-$name" "$prefix/lib/node_modules/$pkg/bin/$name.new"
/bin/mv "$prefix/lib/node_modules/$pkg/bin/$name.new" "$prefix/lib/node_modules/$pkg/bin/$name"
`,
      );
    }

    const tools = new CliTools({
      dataDir: join(home, "data"),
      probe: probe(),
      env,
      configured: () => configured,
      send: () => {},
      progress: () => {},
      busy: () => 0,
      installed: async () => {},
      log: () => {},
    });

    const start = (provider: Provider, version = "2.0.0") =>
      tools.start(
        create(InstallCliSchema, {
          installId: crypto.randomUUID(),
          provider,
          version,
        }),
      );

    await start(Provider.CLAUDE);
    const second = start(Provider.CODEX);

    try {
      await second;
      await expect(start(Provider.CLAUDE)).rejects.toMatchObject({ code: "CLI_INSTALL_SAME_TARGET_RUNNING" });
      await expect(start(Provider.CLAUDE, "3.0.0")).rejects.toMatchObject({ code: "CLI_INSTALL_RUNNING" });
      expect(await eventually(async () => existsSync(join(home, "claude-started")), Boolean)).toBe(true);

      if (!shared) expect(await eventually(async () => existsSync(join(home, "codex-started")), Boolean)).toBe(true);
      writeFileSync(join(home, "release-claude"), "");
      await second;
      expect(await eventually(async () => existsSync(join(home, "codex-started")), Boolean)).toBe(true);
      writeFileSync(join(home, "release-codex"), "");
      await tools.settled(Provider.CLAUDE);
      await tools.settled(Provider.CODEX);
      expect(existsSync(join(home, "overlap"))).toBe(!shared);
      const report = await tools.report();
      expect(report.tools?.find((tool) => tool.provider === Provider.CLAUDE)?.install).toMatchObject({
        state: "succeeded",
      });
      expect(report.tools?.find((tool) => tool.provider === Provider.CODEX)?.install).toMatchObject({
        state: "succeeded",
      });
    } finally {
      writeFileSync(join(home, "release-claude"), "");
      writeFileSync(join(home, "release-codex"), "");
      await second;
      await tools.settled(Provider.CLAUDE);
      await tools.settled(Provider.CODEX);
    }
  });

  test("an install finishing during discovery never reports success with the old version", async () => {
    const { home, env, probe } = device();
    const executable = join(home, ".bun/install/global/node_modules/@openai/codex/bin/codex.js");
    file(executable, fakeCli("0.166.0"));
    link(executable, join(home, ".bun/bin/codex"));
    file(join(home, "updated-codex"), fakeCli("0.170.0"));
    file(join(home, ".bun/bin/bun"), `#!/bin/sh\n/bin/cp '${home}/updated-codex' '${executable}'\n`);
    const captured = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const installed = Promise.withResolvers<void>();
    const base = probe();
    let hold = true;

    const tools = new CliTools({
      dataDir: join(home, "data"),
      probe: {
        ...base,
        version: async (path) => {
          const result = await base.version(path);

          if (hold) {
            hold = false;
            captured.resolve();
            await release.promise;
          }

          return result;
        },
      },
      env,
      configured: () => ({}),
      send: () => {},
      progress: () => {},
      busy: () => 0,
      installed: async () => installed.resolve(),
      log: () => {},
    });

    const report = tools.report();

    try {
      await captured.promise;
      await tools.start(
        create(InstallCliSchema, { installId: crypto.randomUUID(), provider: Provider.CODEX, version: "0.170.0" }),
      );
      await installed.promise;
    } finally {
      release.resolve();
    }

    const entry = (await report).tools?.find((t) => t.provider === Provider.CODEX);
    expect(entry).toMatchObject({ version: "0.170.0", install: { state: "succeeded" } });
  });

  test("the CLI report and the applied configuration name the same copy and version", async () => {
    const { home, probe } = device(["~/homebrew/bin"]);
    file(join(home, "homebrew/Caskroom/codex/0.100.0/codex"), "#!/bin/sh\nexit 1\n");
    link(join(home, "homebrew/Caskroom/codex/0.100.0/codex"), join(home, "homebrew/bin/codex"));
    file(join(home, ".bun/install/global/node_modules/@openai/codex/bin/codex.js"), fakeCli("0.166.0"));
    link(join(home, ".bun/install/global/node_modules/@openai/codex/bin/codex.js"), join(home, ".bun/bin/codex"));

    const reports: unknown[] = [];

    const tools = new CliTools({
      dataDir: join(home, "data"),
      probe: probe(),
      configured: () => ({}),
      send: (r) => reports.push(r),
      progress: () => {},
      busy: () => 0,
      installed: async () => {},
      log: () => {},
    });

    const report = await tools.report();
    const entry = report.tools?.find((t) => t.provider === Provider.CODEX);
    expect(entry).toMatchObject({
      path: join(home, ".bun/bin/codex"),
      version: "0.166.0",
      method: CliInstallMethod.BUN,
    });
    expect(entry?.alternatives?.map((a) => a.path)).toEqual([join(home, "homebrew/bin/codex")]);

    const config = create(WorkerConfigSchema, { version: 1n, codex: { enabled: true }, grok: { enabled: true } });
    const applied = applyWorkerConfig(config, await prepareSystemProbe(config, probe()));

    if (!applied.applied) throw new Error("config was not applied");
    expect(applied.config.codex).toMatchObject({ enabled: true, executable: entry?.path, version: entry?.version });
    const grokEntry = report.tools?.find((t) => t.provider === Provider.GROK);
    expect(grokEntry?.method).toBe(CliInstallMethod.NOT_INSTALLED);
    expect(applied.config.grok.enabled).toBe(false);
  });
});
