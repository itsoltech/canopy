import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CliInstallMethod } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import type { RegistryDownload } from "../acp-registry/download.ts";
import { AcpRegistry } from "../acp-registry/registry.ts";
import { resolveProfiles } from "../providers/profiles.ts";
import { AcpClis } from "./acp-updates.ts";
import { inspectNativeAcp } from "./acp-native.ts";
import type { CliProbe } from "./discovery.ts";

const temp = tempDirs();
const signal = new AbortController().signal;

function put(path: string, bytes: string | Uint8Array) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes, { mode: 0o755 });
}

function probe(home: string, bin = join(home, "prefix", "bin")): CliProbe {
  return {
    platform: "linux",
    home,
    docker: false,
    locate: () => [],
    which: (command) => (existsSync(join(bin, command)) ? join(bin, command) : null),
    realpath: (path) => realpathSync(path),
    version: async () => {
      throw new Error("Unexpected execution of an ACP command");
    },
  };
}

function pkg(prefix: string, name: string, cmd: string, version: string) {
  const root = join(prefix, "lib", "node_modules", name);
  put(join(root, "package.json"), JSON.stringify({ name, bin: { [cmd]: "./cli.js" }, version }));
  put(join(root, "cli.js"), "#!/usr/bin/env node\nprocess.exit(19)\n");

  return root;
}

function select(root: string, exe: string) {
  mkdirSync(dirname(exe), { recursive: true });

  if (existsSync(exe)) unlinkSync(exe);
  symlinkSync(join(root, "cli.js"), exe);
}

function npmFixture(prefix: string) {
  put(
    join(prefix, "bin", "npm"),
    `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const argv = process.argv.slice(2);
const prefix = argv[argv.indexOf("--prefix") + 1];
for (const spec of argv) {
  const at = spec.lastIndexOf("@");
  if (at <= 0) continue;
  const manifest = path.join(prefix, "lib", "node_modules", spec.slice(0, at), "package.json");
  fs.writeFileSync(manifest, JSON.stringify({...JSON.parse(fs.readFileSync(manifest)), version: spec.slice(at + 1)}));
}
fs.writeFileSync(path.join(prefix, "invocation.json"), JSON.stringify(argv));
`,
  );

  return join(prefix, "invocation.json");
}

test("updates the selected OpenCode npm line in its own prefix and rejects a changed bin binding", async () => {
  const home = temp("canopy-native-npm-");
  const prefix = join(home, "prefix");
  const exe = join(prefix, "bin", "opencode");
  const first = pkg(prefix, "opencode-ai", "opencode", "1.4.0");
  const second = pkg(prefix, "@opencode/cli", "opencode", "2.0.0");
  const other = pkg(join(home, "elsewhere"), "opencode-ai", "opencode", "1.0.0");
  const log = npmFixture(prefix);
  select(first, exe);
  const tool = await inspectNativeAcp("opencode", exe, probe(home));
  expect(tool).toMatchObject({
    packageName: "opencode-ai",
    method: CliInstallMethod.NPM,
    version: "1.4.0",
    resource: "prefix:" + prefix,
  });

  if (!tool?.update) throw new Error("Missing npm updater");
  await tool.update("1.4.1", signal, () => {});
  expect(JSON.parse(readFileSync(log, "utf8"))).toContain("opencode-ai@1.4.1");
  expect((await inspectNativeAcp("opencode", exe, probe(home)))?.version).toBe("1.4.1");
  expect(JSON.parse(readFileSync(join(other, "package.json"), "utf8")).version).toBe("1.0.0");
  select(second, exe);
  expect(await inspectNativeAcp("opencode", exe, probe(home))).toMatchObject({
    packageName: "@opencode/cli",
    version: "2.0.0",
  });
  unlinkSync(log);
  await expect(tool.update("1.4.2", signal, () => {})).rejects.toThrow("installation changed");
  expect(existsSync(log)).toBe(false);
});

test("pairs the OpenMA adapter with the explicit engine from the same prefix", async () => {
  const home = temp("canopy-native-pi-");
  const prefix = join(home, "prefix");
  const exe = join(prefix, "bin", "openma-pi-acp");
  const adapter = pkg(prefix, "@openma/pi-acp", "openma-pi-acp", "0.1.8");
  const engine = pkg(prefix, "@earendil-works/pi-coding-agent", "pi", "1.6.1");
  const other = pkg(join(home, "external"), "@earendil-works/pi-coding-agent", "pi", "1.5.2");
  select(adapter, exe);
  select(engine, join(prefix, "bin", "pi"));
  const log = npmFixture(prefix);
  const device = probe(home);
  // Releases before 0.1.9 imported a regular dependency and ignored the configured engine path.
  expect((await inspectNativeAcp("pi", exe, device, engine))?.update).toBeUndefined();
  const engineName = "@earendil-works/pi-coding-agent";
  put(
    join(adapter, "package.json"),
    JSON.stringify({
      name: "@openma/pi-acp",
      version: "0.1.9",
      bin: { "openma-pi-acp": "./cli.js" },
      peerDependencies: { [engineName]: ">=1.3.0 <2" },
    }),
  );
  expect((await inspectNativeAcp("pi", exe, device, engine))?.version).toBe("0.1.9+pi.1.6.1");
  expect((await inspectNativeAcp("pi", exe, device, other))?.version).toBe("0.1.9");
  expect((await inspectNativeAcp("pi", exe, device))?.version).toBe("0.1.9");

  const source: RegistryDownload = async (url) => {
    const data = url.includes("/@openma%2fpi-acp/")
      ? { name: "@openma/pi-acp", version: "0.1.10", peerDependencies: { [engineName]: "^1.6.0" } }
      : {
          name: engineName,
          "dist-tags": { latest: "2.0.0" },
          versions: Object.fromEntries(
            ["1.6.1", "1.7.0", "2.0.0"].map((version) => [version, { name: engineName, version }]),
          ),
        };

    return {
      status: 200,
      headers: new Headers(),
      body: (async function* () {
        yield Buffer.from(JSON.stringify(data));
      })(),
      close() {},
    };
  };

  const workerRegistry = new AcpRegistry(source, () => ({ target: undefined, npm: null, uv: null, python: null }));
  const checked: string[] = [];

  const registry = {
    open: source,
    latest: (id: string, signal: AbortSignal) => {
      checked.push(id);

      return workerRegistry.latest(id, signal);
    },
  };

  const bridge = await inspectNativeAcp("pi", exe, device, undefined, registry);

  if (!bridge?.update) throw new Error("Missing adapter updater");
  await expect(bridge.update("0.1.10", signal, () => {})).rejects.toThrow("changes its supported Pi versions");

  expect(checked).toEqual([]);
  const selected = await inspectNativeAcp("pi", exe, device, engine, registry);

  if (!selected?.update) throw new Error("Missing updater for the selected Pi pair");
  expect(await selected.latest?.(signal)).toBe("0.1.10+pi.1.7.0");
  expect(checked).toEqual(["pi"]);
  await expect(selected.update("0.1.10+pi.2.0.0", signal, () => {})).rejects.toThrow("compatible Pi");
  expect(existsSync(log)).toBe(false);
  await selected.update("0.1.10+pi.1.7.0", signal, () => {});
  expect((await inspectNativeAcp("pi", exe, device, engine))?.version).toBe("0.1.10+pi.1.7.0");
  expect(JSON.parse(readFileSync(join(other, "package.json"), "utf8")).version).toBe("1.5.2");
});

test("a different package providing kimi and the unrelated fx utility have no updater", async () => {
  const home = temp("canopy-native-unrelated-");
  const prefix = join(home, "prefix");
  const kimi = join(prefix, "bin", "kimi");
  pkg(prefix, "@moonshot-ai/kimi-code", "kimi", "2.7.1");
  select(pkg(prefix, "another-tool", "kimi", "1.4.0"), kimi);
  const fx = join(home, ".local", "bin", "fx");
  put(fx, Buffer.from("\u007fELF\0fx 35.0.0\0"));

  for (const [id, path] of [
    ["kimi-code", kimi],
    ["vercel-fx", fx],
  ] as const) {
    const tool = await inspectNativeAcp(id, path, probe(home));
    expect(tool?.version).toBe("");
    expect(tool?.update).toBeUndefined();
    expect(tool?.latest).toBeUndefined();
  }
});

test.each(["oh-my-pi", "vercel-fx"] as const)(
  "%s verifies the installed bytes and the requested publisher asset before replacing the executable",
  async (id) => {
    const home = temp("canopy-native-binary-");
    const omp = id === "oh-my-pi";
    const device = probe(home);
    const cmd = omp ? "omp" : "fx";
    const exe = join(home, ".local", "bin", cmd);
    const asset = omp ? "omp-linux-x64" : "fx-linux-x86_64.tar.gz";
    const releases = `https://github.com/${omp ? "can1357/oh-my-pi" : "vercel-labs/fx"}/releases`;
    const files = new Map<string, Buffer>();

    const binary = (version: string) =>
      Buffer.from(
        "\u007fELF" + (omp ? `--user-agent=omp/${version}\0---- Bun! ----` : `\0fx/${version}\0https://releases.fx.sh`),
      );

    for (const version of ["1.0.0", "1.0.1"]) {
      const bytes = binary(version);
      const artifact = omp ? bytes : Buffer.from(await new Bun.Archive({ fx: bytes }, { compress: "gzip" }).bytes());
      const root = releases + "/download/v" + version + "/";
      files.set(root + asset, artifact);
      files.set(
        root + (omp ? "SHA256SUMS.txt" : asset + ".sha256"),
        Buffer.from(createHash("sha256").update(artifact).digest("hex") + "  " + asset + "\n"),
      );
    }

    const open: RegistryDownload = async (url) => {
      const bytes = files.get(url);

      if (!bytes) throw new Error("Unexpected publisher URL: " + url);

      return {
        status: 200,
        headers: new Headers(),
        finalUrl: url,
        body: (async function* () {
          yield bytes;
        })(),
        close() {},
      };
    };

    put(exe, Buffer.concat([binary("1.0.0"), Buffer.from("modified")]));

    const registry = {
      open,
      host: () => ({ target: "linux-x86_64", npm: null, uv: null, python: null }),
      latest: async (agentId: string, cancellation?: AbortSignal) => {
        expect(agentId).toBe(id);
        expect(cancellation).toBe(signal);

        return "1.0.2";
      },
    };

    const selected = () => inspectNativeAcp(id, exe, device, undefined, registry);
    const changed = await selected();

    if (!changed?.update) throw new Error("Missing native updater");
    await expect(changed.update("1.0.1", signal, () => {})).rejects.toThrow("differs from the published release");
    expect(readFileSync(exe)).toEqual(Buffer.concat([binary("1.0.0"), Buffer.from("modified")]));
    put(exe, binary("1.0.0"));
    const installed = await selected();
    expect(await installed?.latest?.(signal)).toBe("1.0.2");

    if (!installed?.update) throw new Error("Missing native updater");
    const url = releases + "/download/v1.0.1/" + asset;
    const published = files.get(url)!;
    files.set(url, Buffer.concat([published, Buffer.from("changed")]));
    await expect(installed.update("1.0.1", signal, () => {})).rejects.toThrow("SHA-256 did not match");
    expect(readFileSync(exe)).toEqual(binary("1.0.0"));
    files.set(url, published);
    await installed.update("1.0.1", signal, () => {});
    expect(readFileSync(exe)).toEqual(binary("1.0.1"));
  },
);

test("uv owns the selected Vibe launcher only with a matching wheel record and a public, unpinned tool receipt", async () => {
  const home = temp("canopy-native-vibe-");
  const root = join(home, "tools", "mistral-vibe");
  const exe = join(home, "prefix", "bin", "vibe-acp");
  const script = "#!/usr/bin/python3\nfrom vibe.acp.entrypoint import main\nmain()\n";
  const local = join(root, "bin", "vibe-acp");
  const dist = join(root, "lib/python3.12/site-packages/mistral_vibe-2.1.0.dist-info");
  put(local, script);
  mkdirSync(dirname(exe), { recursive: true });
  symlinkSync(local, exe);
  put(join(dirname(exe), "uv"), "#!/bin/sh\nexit 1\n");
  put(join(dist, "METADATA"), "Name: mistral-vibe\nVersion: 2.1.0\n");
  put(join(dist, "entry_points.txt"), "[console_scripts]\nvibe-acp = vibe.acp.entrypoint:main\n");
  put(
    join(dist, "RECORD"),
    `../../../bin/vibe-acp,sha256=${createHash("sha256").update(script).digest("base64url")},${script.length}\n`,
  );
  const receipt = join(root, "uv-receipt.toml");

  const index =
    '[tool.options]\nindex = [{ url = "https://pypi.org/simple", explicit = false, default = true, format = "simple", authenticate = "auto" }]\n';

  const metadata =
    '[tool]\nrequirements = [{ name = "mistral-vibe" }]\nentrypoints = [{ name = "vibe-acp", from = "mistral-vibe", install-path = ' +
    JSON.stringify(exe) +
    " }]\n";

  put(receipt, metadata + index);
  const inspect = () => inspectNativeAcp("mistral-vibe", exe, probe(home));
  const tool = await inspect();
  expect(tool).toMatchObject({ method: CliInstallMethod.UV, version: "2.1.0", resource: "uv:" + root });

  if (!tool?.update) throw new Error("Missing uv updater");
  put(receipt, metadata + index.replace("pypi.org", "packages.example.org"));
  expect((await inspect())?.update).toBeUndefined();
  await expect(tool.update("2.2.0", signal, () => {})).rejects.toThrow("Check the selected uv installation");
  put(receipt, metadata);
  put(local, script + "# locally modified\n");
  expect((await inspect())?.update).toBeUndefined();
});

test("recognizes the Windows npm launcher for Kimi Code and leaves a customized wrapper manual", async () => {
  const home = temp("canopy-native-cmd-");
  const prefix = join(home, "npm");
  const root = join(prefix, "node_modules", "@moonshot-ai", "kimi-code");
  const exe = join(prefix, "kimi.cmd");
  put(
    join(root, "package.json"),
    JSON.stringify({ name: "@moonshot-ai/kimi-code", version: "2.7.1", bin: { kimi: "dist/main.mjs" } }),
  );
  put(join(root, "dist", "main.mjs"), "#!/usr/bin/env node\n");
  put(join(prefix, "npm.cmd"), "@exit /b 1\r\n");

  const shim = [
    "@ECHO off",
    "GOTO start",
    ":find_dp0",
    "SET dp0=%~dp0",
    "EXIT /b",
    ":start",
    "SETLOCAL",
    "CALL :find_dp0",
    "",
    'IF EXIST "%dp0%\\node.exe" (',
    '  SET "_prog=%dp0%\\node.exe"',
    ") ELSE (",
    '  SET "_prog=node"',
    "  SET PATHEXT=%PATHEXT:;.JS;=;%",
    ")",
    "",
    'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@moonshot-ai\\kimi-code\\dist\\main.mjs" %*',
    "",
  ].join("\r\n");

  put(exe, shim);
  const device: CliProbe = { ...probe(home, prefix), platform: "win32" };
  const installed = await inspectNativeAcp("kimi-code", exe, device);
  expect(installed).toMatchObject({
    method: CliInstallMethod.NPM,
    packageName: "@moonshot-ai/kimi-code",
    version: "2.7.1",
  });
  expect(installed?.update).toBeFunction();
  put(exe, shim.replace("CALL :find_dp0", "CALL :find_dp0\r\necho custom launcher"));
  expect((await inspectNativeAcp("kimi-code", exe, device))?.update).toBeUndefined();
});

test("an npm prefix with only a Volta shim available cannot install into Volta's inventory", async () => {
  const home = temp("canopy-native-npm-shim-");
  const prefix = join(home, "prefix");
  const exe = join(prefix, "bin", "qwen");
  select(pkg(prefix, "@qwen-code/qwen-code", "qwen", "1.3.0"), exe);
  const bin = join(home, ".volta", "bin");
  const shim = join(bin, "volta-shim");
  put(shim, "#!/bin/sh\nexit 1\n");
  symlinkSync(shim, join(bin, "npm"));
  const tool = await inspectNativeAcp("qwen-code", exe, probe(home, bin));
  expect(tool).toMatchObject({
    packageRoot: realpathSync(join(prefix, "lib/node_modules/@qwen-code/qwen-code")),
    version: "1.3.0",
    method: CliInstallMethod.NPM,
  });
  expect(tool?.update).toBeUndefined();
  expect(tool?.detail).toContain("npm executable");
});

test("the worker checks its native Oh My Pi binary and npm profile against their respective release sources", async () => {
  const home = temp("canopy-native-omp-npm-");
  const prefix = join(home, "prefix");
  const exe = join(prefix, "bin", "omp");
  select(pkg(prefix, "@oh-my-pi/pi-coding-agent", "omp", "19.0.0"), exe);
  const binary = join(home, ".local", "bin", "omp");
  put(binary, Buffer.from("\u007fELF--user-agent=omp/19.0.0\0---- Bun! ----"));

  const open: RegistryDownload = async (url, cancellation) => {
    expect(url).toBe("https://registry.npmjs.org/-/package/@oh-my-pi/pi-coding-agent/dist-tags");
    expect(cancellation.aborted).toBe(false);

    return {
      status: 200,
      headers: new Headers(),
      close() {},
      body: (async function* () {
        yield Buffer.from('{"latest":"19.1.0"}');
      })(),
    };
  };

  const registry = {
    open,
    host: () => ({ target: "linux-x86_64", npm: null, uv: null, python: null }),
    latest: async (id: string) => {
      expect(id).toBe("oh-my-pi");

      return "20.0.0";
    },
    update: async () => {
      throw new Error("Unexpected managed install");
    },
  };

  const worker = new AcpClis({ dataDir: home, probe: probe(home), registry }, Date.now);
  worker.configure(
    resolveProfiles(
      [exe, binary].map((executablePath, index) => ({
        id: "omp-" + index,
        providers: ["acp"],
        kind: "native",
        runtime: { executablePath, launchArgs: ["acp"] },
      })),
      ["acp"],
    ),
  );

  try {
    await worker.checkUpdates();
    expect(await worker.entries()).toMatchObject([
      { toolId: "omp-0", path: exe, method: CliInstallMethod.NPM, version: "19.0.0", latestVersion: "19.1.0" },
      { toolId: "omp-1", path: binary, method: CliInstallMethod.NATIVE, version: "19.0.0", latestVersion: "20.0.0" },
    ]);
  } finally {
    worker.close();
  }
});
