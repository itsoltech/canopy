import { describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { CliInstallMethod, InstallCliSchema, Provider } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { BuiltInClis } from "./built-in.ts";
import { cliOf, discoverCli, deviceCliProbe } from "./discovery.ts";
import { locate } from "./locations.ts";
import { planRecipe } from "./recipes.ts";

const tempDir = tempDirs();

describe("CLI locations", () => {
  test("offers a pinned Codex update only for the macOS standalone launcher", async () => {
    const home = realpathSync(tempDir("canopy-cli-location-"));
    const bin = join(home, ".local/bin");
    const launcher = join(bin, "codex");
    const root = join(home, ".codex/packages/standalone");
    const release = join(root, "releases/0.177.1-aarch64-apple-darwin");
    const binary = join(release, "bin/codex");
    mkdirSync(bin, { recursive: true });
    mkdirSync(join(release, "bin"), { recursive: true });
    writeFileSync(binary, "", { mode: 0o755 });
    symlinkSync(release, join(root, "current"));
    symlinkSync(join(root, "current/bin/codex"), launcher);

    const device = deviceCliProbe({ platform: "darwin", home, docker: false, env: () => ({ PATH: bin }) });

    const probe = {
      ...device,
      locate: (command: string) => (command === "codex" ? device.locate(command) : []),
      which: () => null,
      version: async () => ({ line: "codex-cli 0.177.1" }),
    };

    const tools = new BuiltInClis({ dataDir: home, probe, configured: () => ({}) });
    const entry = (await tools.entries()).find((tool) => tool.provider === Provider.CODEX);
    expect(entry).toMatchObject({ method: CliInstallMethod.NATIVE, version: "0.177.1", installable: true });

    const codex = cliOf(Provider.CODEX)!;
    const found = await discoverCli(codex, undefined, probe);

    expect(planRecipe(found, "0.177.3", probe).recipe).toEqual({
      kind: "script",
      url: "https://chatgpt.com/codex/install.sh",
      args: ["--release", "0.177.3"],
    });

    const pinned = await discoverCli(codex, binary, probe);
    unlinkSync(launcher);
    symlinkSync(binary, launcher);
    const direct = await discoverCli(codex, undefined, probe);

    for (const cli of [pinned, direct]) {
      expect(cli.method).toBe(CliInstallMethod.OTHER);
      expect(planRecipe(cli, "0.177.3", probe).recipe).toBeUndefined();
    }
  });

  test("finds the Windows Antigravity CLI outside PATH", () => {
    const home = tempDir("canopy-cli-location-");
    const local = join(home, "AppData", "Local");
    const bin = join(local, "agy", "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "agy.exe"), "");
    expect(locate({ platform: "win32", home, env: { LOCALAPPDATA: local } }, "agy")).toEqual([
      { path: join(bin, "agy.exe"), broken: false },
    ]);
  });

  test("finds npm cmd launchers on Windows", () => {
    const directory = tempDir("canopy-cli-location-");
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "claude.cmd"), "@echo off\r\n");

    expect(locate({ platform: "win32", home: directory, env: { PATH: directory } }, "claude")).toEqual([
      { path: join(directory, "claude.cmd"), broken: false },
    ]);
  });

  test("offers a Windows Bun update only when the launcher, sidecar and global package agree", async () => {
    const home = realpathSync(tempDir("canopy-cli-location-"));
    const bin = join(home, ".bun/bin");
    const global = join(home, ".bun/install/global");
    const pkg = join(global, "node_modules/@openai/codex");
    const launcher = join(bin, "codex.exe");
    const sidecar = join(bin, "codex.bunx");
    const bun = join(bin, "bun.exe");
    mkdirSync(bin, { recursive: true });
    mkdirSync(join(pkg, "bin"), { recursive: true });
    writeFileSync(bun, "");
    writeFileSync(join(pkg, "bin/codex.js"), "#!/usr/bin/env node");
    writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "@openai/codex", bin: { codex: "bin/codex.js" } }));
    writeFileSync(launcher, "MZ\0Bun failed to remap this bin");

    // Bun v5 Node launcher: 108 path bytes, 10 interpreter bytes and the relative-target flags.
    const sidecarBytes = Buffer.concat([
      Buffer.from('install\\global\\node_modules\\@openai\\codex\\bin\\codex.js"\0node ', "utf16le"),
      Buffer.from("6c0000000a00000037ab", "hex"),
    ]);

    writeFileSync(sidecar, sidecarBytes);
    const device = deviceCliProbe({ platform: "win32", home, docker: false, env: () => ({ PATH: "" }) });
    const probe = { ...device, version: async () => ({ line: "codex-cli 0.177.3" }) };
    const codex = cliOf(Provider.CODEX)!;
    const discover = () => discoverCli(codex, undefined, probe);
    const found = await discover();
    expect(found).toMatchObject({
      method: CliInstallMethod.BUN,
      path: launcher,
      resolvedPath: launcher,
      version: "0.177.3",
    });
    expect(planRecipe(found, "0.180.0", probe).recipe).toEqual({
      kind: "run",
      argv: [bun, "add", "--global", "@openai/codex@0.180.0"],
      env: { BUN_INSTALL_BIN: bin, BUN_INSTALL_GLOBAL_DIR: global },
    });

    const tools = new BuiltInClis({ dataDir: home, probe, configured: () => ({}) });
    const pending = await tools.prepare(create(InstallCliSchema, { provider: Provider.CODEX, version: "0.180.0" }));
    expect(pending.resource).toBe("bun:global");
    writeFileSync(sidecar, sidecarBytes.subarray(0, -2));
    await expect(pending.run(() => {})).rejects.toThrow("The Codex installation changed");
    expect((await discover()).method).toBe(CliInstallMethod.OTHER);
    writeFileSync(sidecar, sidecarBytes);
    writeFileSync(launcher, "MZ\0unrelated executable");
    expect((await discover()).method).toBe(CliInstallMethod.OTHER);
    writeFileSync(launcher, "MZ\0Bun failed to remap this bin");
    writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "@openai/codex", bin: { codex: "bin/other.js" } }));
    expect((await discover()).method).toBe(CliInstallMethod.OTHER);
  });
});
