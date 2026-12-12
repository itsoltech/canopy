import { describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CliInstallMethod, Provider } from "@canopy/contracts";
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
});
