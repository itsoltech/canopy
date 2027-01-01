import { expect, test } from "bun:test";
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import {
  AgentTool,
  InstallAgentToolSchema,
  RunAgentToolSchema,
  AgentToolInstallStatusSchema,
  AgentToolInfoSchema,
  type AgentToolInfo,
  type AgentToolInstallStatus,
} from "@canopy/contracts";
import { AgentTools } from "./index.ts";
import { installAgentTool, type AgentToolInstallInput } from "./install.ts";
import { managedPrefix, resolveLauncher } from "./paths.ts";
import { agentToolSpec } from "./specs.ts";
import { executable, fixture } from "./fixtures.test-support.ts";

const command = (tool = AgentTool.BROWSER, id = "install-test") =>
  create(InstallAgentToolSchema, { tool, installId: id, installRuntime: true });

function installer(f: ReturnType<typeof fixture>, diagnostic = "", script = f.script) {
  const templates = new Map<string, string>();

  for (const tool of [AgentTool.BROWSER, AgentTool.DESKTOP, AgentTool.DEVICE]) {
    const name = agentToolSpec(tool).executable;
    const path = join(f.dir, `${name}.template`);
    executable(path, script(tool));
    templates.set(name, path);
  }

  const log = join(f.dir, "npm.jsonl");

  const path = executable(
    join(f.dir, "npm"),
    `
import { appendFileSync, copyFileSync, chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
const write = event => appendFileSync(${JSON.stringify(log)}, JSON.stringify({event, args, secret: Boolean(process.env.API_KEY || process.env.CANOPY_WORKER_TOKEN)}) + "\\n");
write("start");
await new Promise(resolve => setTimeout(resolve, 30));
const prefix = args[args.indexOf("--prefix") + 1];
const name = args.at(-1).split("@")[0];
const templates = new Map(${JSON.stringify([...templates])});
mkdirSync(join(prefix, "bin"), { recursive: true });
const path = join(prefix, "bin", name);
copyFileSync(templates.get(name), path); chmodSync(path, 0o700);
console.log(${JSON.stringify(diagnostic)});
write("end");
`,
  );

  return {
    path,
    calls: () =>
      readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
  };
}

function settingsOpener(f: ReturnType<typeof fixture>, exitCode = 0) {
  return executable(
    join(f.dir, "open"),
    `
import { appendFileSync } from "node:fs";
const privateEnv = Boolean(process.env.CANOPY_WORKER_TOKEN || process.env.API_KEY || process.env.CANOPY_DESKTOP_APP_PATH);
appendFileSync(${JSON.stringify(f.log)}, JSON.stringify({tool: "open", event: "start", args: process.argv.slice(2), privateEnv}) + "\\n");
process.exit(${exitCode});
`,
  );
}

function updateWorker(f: ReturnType<typeof fixture>, tool: AgentTool, platform: NodeJS.Platform = "linux") {
  const spec = agentToolSpec(tool);
  const finished = Promise.withResolvers<AgentToolInfo>();

  const paths = new Map([
    ["npm", join(f.dir, "npm")],
    [spec.executable, f.path(tool)],
  ]);

  if (platform === "darwin") paths.set("open", settingsOpener(f));

  const manager = new AgentTools({
    dataDir: f.dir,
    probe: {
      which: (name) => paths.get(name) ?? null,
      platform,
    },
    env: f.env,
    send(report) {
      const info = report.tools?.find((item) => item.tool === tool);

      if (info?.install && info.install.state !== "running" && (tool !== AgentTool.DEVICE || info.deviceInventory))
        finished.resolve(create(AgentToolInfoSchema, info));
    },
    progress() {},
  });

  return {
    manager,
    probe: async () => (await manager.probe()).tools?.find((item) => item.tool === tool),
    async install(version: string, upgradeOnly = true) {
      await manager.install(
        create(InstallAgentToolSchema, {
          tool,
          version,
          upgradeOnly,
          installId: "update",
          installRuntime: tool === AgentTool.BROWSER,
        }),
      );

      return finished.promise;
    },
  };
}

test("Browser updates switch verified prefixes, retain the previous version and repair the selection after restart", async () => {
  const f = fixture();
  const tool = AgentTool.BROWSER;
  const spec = agentToolSpec(tool);
  const original = executable(join(managedPrefix(f.dir, spec), "bin", spec.executable), f.script(tool));
  const npm = installer(f, "", (id) => f.script(id, "2.0.0"));
  const worker = updateWorker(f, tool);
  expect(await worker.probe()).toMatchObject({ managed: true, activeVersion: "0.43.0", path: original });

  const updated = await worker.install("2.0.0");
  expect(updated).toMatchObject({
    activeVersion: "2.0.0",
    version: "2.0.0",
    ready: true,
    managed: true,
    install: { state: "succeeded", targetVersion: "2.0.0" },
  });
  expect(updated.path).not.toBe(original);
  expect(existsSync(original)).toBe(true);
  expect(npm.calls()[0].args.at(-1)).toBe("agent-browser@2.0.0");
  expect(worker.manager.localMcpServers([tool])[0]?.command).toBe(updated.path);
  await worker.manager.close();

  const restarted = updateWorker(f, tool);
  expect(await restarted.probe()).toMatchObject({ activeVersion: "2.0.0", path: updated.path });
  const scope = create(RunAgentToolSchema, { tool, session: "test", operation: "snapshot" });
  expect((await restarted.manager.resolvePreviewScope(scope)).executable).toBe(updated.path);
  await expect(restarted.install("2.0.0")).rejects.toThrow("newer than 2.0.0");
  await expect(restarted.install("0.43.0")).rejects.toThrow("newer than 2.0.0");

  rmSync(updated.path);
  executable(f.path(tool), f.script(tool, "2.0.0"));
  expect(await restarted.probe()).toMatchObject({ activeVersion: "2.0.0", managed: false, installed: false });
  expect(await restarted.install("", false)).toMatchObject({ path: updated.path, managed: true, ready: true });
  expect(npm.calls().at(-1).args.at(-1)).toBe("agent-browser@2.0.0");
  await restarted.manager.close();
});

test("a queued update cannot reinstall a version activated by an earlier installer", async () => {
  const f = fixture();
  const tool = AgentTool.BROWSER;
  const spec = agentToolSpec(tool);
  executable(join(managedPrefix(f.dir, spec), "bin", spec.executable), f.script(tool));
  const npm = installer(f, "", (id) => f.script(id, "0.44.0"));
  const first = updateWorker(f, tool);
  const queued = updateWorker(f, tool);

  const [updated, stale] = await Promise.all([first.install("0.44.0"), queued.install("0.44.0")]);

  expect(updated.install?.state).toBe("succeeded");
  expect(stale.install?.state).toBe("failed");
  expect(stale.install?.error).toContain("newer than 0.44.0");
  expect(npm.calls().map((call) => call.event)).toEqual(["start", "end"]);
  await first.manager.close();
  await queued.manager.close();

  const repair = updateWorker(f, tool);
  expect((await repair.install("0.44.0", false)).install?.state).toBe("succeeded");
  expect(npm.calls().map((call) => call.event)).toEqual(["start", "end", "start", "end"]);
  await repair.manager.close();
});

test("a failed browser runtime check leaves the earlier managed selection active after restart", async () => {
  const f = fixture();
  const tool = AgentTool.BROWSER;
  const spec = agentToolSpec(tool);
  executable(join(managedPrefix(f.dir, spec), "bin", spec.executable), f.script(tool));
  installer(f, "", (id) => f.script(id, "0.45.0"));
  const worker = updateWorker(f, tool);
  const previous = await worker.install("0.45.0");
  expect(previous.install?.state).toBe("succeeded");
  await worker.manager.close();

  installer(
    f,
    "",
    (id) => `
if (process.argv.includes("doctor")) { console.log(JSON.stringify({success:false,checks:[{id:"launch",status:"fail",message:"Chrome cannot launch"}]})); process.exit(1); }
${f.script(id, "0.46.0")}`,
  );
  const retry = updateWorker(f, tool);
  const failed = await retry.install("0.46.0");
  expect(failed.install).toMatchObject({ state: "failed", targetVersion: "0.46.0" });
  expect(failed.install?.error).toContain("Chrome cannot launch");
  expect(failed).toMatchObject({ path: previous.path, activeVersion: "0.45.0", ready: true });
  await retry.manager.close();

  const restarted = updateWorker(f, tool);
  expect(await restarted.probe()).toMatchObject({ path: previous.path, activeVersion: "0.45.0", ready: true });
  await restarted.manager.close();
});

test("workers refuse PATH updates and non-stable or non-exact versions before spawning npm", async () => {
  const f = fixture();
  const tool = AgentTool.BROWSER;
  installer(f);
  const worker = updateWorker(f, tool);
  expect(await worker.probe()).toMatchObject({ managed: false, activeVersion: "0.43.0", ready: true });
  await expect(worker.install("0.44.0")).rejects.toThrow("own installation");
  f.state(tool, { version: "0.44.0" });
  expect(await worker.probe()).toMatchObject({ managed: false, activeVersion: "0.43.0", ready: false });

  const spec = agentToolSpec(tool);
  f.state(tool, {});
  executable(join(managedPrefix(f.dir, spec), "bin", spec.executable), f.script(tool));
  expect(await worker.probe()).toMatchObject({ managed: true, ready: true });

  await expect(worker.install("0.44.0", false)).rejects.toThrow("pinned to 0.43.0");

  for (const version of ["", "latest", "^1.0.0", "1.0.0-beta.1", "1.0.0+build", "../1.0.0", "0.41.0"])
    await expect(worker.install(version)).rejects.toThrow("newer than 0.43.0");

  expect(existsSync(join(f.dir, "npm.jsonl"))).toBe(false);
  await worker.manager.close();
});

function deviceInstaller(f: ReturnType<typeof fixture>, failure?: "toolchain" | "inventory") {
  const evidence = { available: 0, booted: 0, ...(failure === "inventory" && { failures: [{ code: "ADB_ERROR" }] }) };

  const checks = [
    { id: "device", status: "fail", summary: "No local devices found.", evidence },
    ...(failure === "toolchain" ? [{ id: "toolchain", status: "fail", summary: "Invalid SDK" }] : []),
  ];

  installer(
    f,
    "",
    (id) => `
if (process.argv.includes("doctor")) {
  console.log(JSON.stringify({success:true,data:{status:"fail",checks:${JSON.stringify(checks)}}})); process.exit(1);
}
if (process.argv.at(-1) === "devices") {
  console.log(JSON.stringify({success:true,data:{devices:[{id:"Pixel_9",name:"Pixel",platform:"android",kind:"emulator"}]}})); process.exit(0);
}
if (process.argv.at(-1) === "list") { console.log(JSON.stringify({success:true,data:{sessions:[]}})); process.exit(0); }
${f.script(id, "0.22.0")}`,
  );
}

test("updated Device serves inventory, MCP and Preview before a target is ready after restart", async () => {
  const f = fixture();
  const tool = AgentTool.DEVICE;
  const spec = agentToolSpec(tool);
  executable(join(managedPrefix(f.dir, spec), "bin", spec.executable), f.script(tool));
  deviceInstaller(f);
  const worker = updateWorker(f, tool);
  const updated = await worker.install("0.22.0");
  expect(updated.install?.state).toBe("succeeded");
  expect(updated.ready).toBe(false);
  expect(updated.deviceInventory?.devices[0]?.id).toBe("Pixel_9");
  await worker.manager.close();

  const restarted = updateWorker(f, tool);
  const info = await restarted.probe();
  expect(info).toMatchObject({ activeVersion: "0.22.0", ready: false, managed: true });
  expect(info?.deviceInventory?.devices?.[0]?.id).toBe("Pixel_9");
  expect(restarted.manager.localMcpServers([tool], "thread")[0]?.command).toBe(updated.path);
  const scope = create(RunAgentToolSchema, { tool, session: "thread", operation: "snapshot" });
  expect((await restarted.manager.resolvePreviewScope(scope)).executable).toBe(updated.path);
  await expect(restarted.manager.run(scope)).rejects.toThrow("No local devices found.");
  await restarted.manager.close();
});

test.each(["toolchain", "inventory"] as const)(
  "Device updates keep the previous version when %s checks fail",
  async (failure) => {
    const f = fixture();
    const tool = AgentTool.DEVICE;
    const spec = agentToolSpec(tool);
    const original = executable(join(managedPrefix(f.dir, spec), "bin", spec.executable), f.script(tool));
    deviceInstaller(f, failure);
    const worker = updateWorker(f, tool);
    const failed = await worker.install("0.22.0");
    expect(failed).toMatchObject({ activeVersion: "0.21.37", path: original, install: { state: "failed" } });
    expect(failed.install?.error).toContain(failure === "toolchain" ? "Invalid SDK" : "No local devices found.");
    await worker.manager.close();
  },
);

test("macOS upgrades open Accessibility once without starting the floating guide", async () => {
  const f = fixture();
  const tool = AgentTool.DESKTOP;
  const spec = agentToolSpec(tool);
  executable(join(managedPrefix(f.dir, spec), "bin", spec.executable), f.script(tool));
  f.state(tool, { platform: "macos", denied: true });
  installer(f, "", (id) => f.script(id, "1.4.0"));
  const worker = updateWorker(f, tool, "darwin");
  const info = await worker.install("1.4.0");
  expect(info).toMatchObject({ activeVersion: "1.4.0", managed: true, ready: false, install: { state: "succeeded" } });
  expect(
    f
      .calls()
      .filter((call) => call.tool === "open")
      .map((call) => call.args),
  ).toEqual([[expect.stringMatching(/^x-apple\.systempreferences:.*\?Privacy_Accessibility$/)]]);
  expect(f.calls().some((call) => call.args[0] === "permissions")).toBe(false);
  await worker.manager.close();
});

test("installs use a managed prefix, exact package version, stripped env and verified browser runtime", async () => {
  const f = fixture();
  const npm = installer(f, "provider-private-value worker-private-value");
  const lines: string[] = [];
  const spec = agentToolSpec(AgentTool.BROWSER);
  await installAgentTool({
    command: command(),
    spec,
    npm: npm.path,
    dataDir: f.dir,
    env: f.env,
    platform: "linux",
    emit: async (line) => {
      lines.push(line);
    },
  });
  const calls = npm.calls();

  expect(calls[0].args).toEqual([
    "install",
    "--global",
    "--prefix",
    managedPrefix(f.dir, spec),
    "--no-fund",
    "--no-audit",
    "--include=optional",
    "--allow-scripts=agent-browser",
    "agent-browser@0.43.0",
  ]);
  expect(calls[0].secret).toBe(false);
  expect(lines.join("\n")).not.toContain("provider-private-value");
  expect(lines.join("\n")).not.toContain("worker-private-value");
  expect(f.calls().map((call) => call.args[0])).toEqual([
    "--version",
    "--version",
    "install",
    "install",
    "doctor",
    "doctor",
  ]);
});

test("Windows desktop install verifies the bundled executable and falls back to the npm entry when absent", async () => {
  const f = fixture();
  const spec = agentToolSpec(AgentTool.DESKTOP);
  const dataDir = join(f.dir, "local worker data");
  f.state(AgentTool.DESKTOP, { platform: "windows" });

  const npm = executable(
    join(f.dir, "npm.mjs"),
    `
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
const prefix = args[args.indexOf("--prefix") + 1];
const pkg = join(prefix, "node_modules", "agent-desktop");
mkdirSync(join(pkg, "bin"), { recursive: true });
writeFileSync(join(prefix, "agent-desktop.cmd"), "@echo off\\r\\nexit /b 1\\r\\n");
writeFileSync(join(pkg, "package.json"), JSON.stringify({ type: "module", bin: { "agent-desktop": "bin/agent-desktop" } }));
writeFileSync(join(pkg, "bin", "agent-desktop"), ${JSON.stringify(`#!/usr/bin/env node\r\n${f.script(AgentTool.DESKTOP)}`)}, { mode: 0o600 });
`,
  );

  const input: AgentToolInstallInput = {
    command: command(AgentTool.DESKTOP),
    spec,
    npm,
    dataDir,
    env: f.env,
    platform: "win32",
    emit: async () => {},
  };

  await installAgentTool(input);
  expect(
    f
      .calls()
      .filter((call) => call.event === "start")
      .map((call) => call.args),
  ).toEqual([["--version"], ["--session", "canopy-readiness", "status"]]);

  f.state(AgentTool.DESKTOP, { platform: "windows", version: "1.3.1-preview" });
  await expect(installAgentTool(input)).rejects.toThrow("expected version 1.3.1 (found 1.3.1-preview)");

  // A working npm entry must not mask a different version in the executable used for MCP.
  f.state(AgentTool.DESKTOP, { platform: "windows" });
  const prefix = managedPrefix(dataDir, spec);
  const bin = join(prefix, "node_modules", spec.packageName, "bin");
  const shim = join(prefix, "agent-desktop.cmd");
  const native = join(bin, `agent-desktop-win32-${process.arch}.exe`);
  expect(resolveLauncher(shim, "agent-desktop")).toBe(join(bin, "agent-desktop"));
  copyFileSync(process.execPath, native);
  expect(resolveLauncher(shim, "agent-desktop")).toBe(native);
  await expect(installAgentTool(input)).rejects.toThrow(`expected version 1.3.1 (found ${Bun.version})`);
});

test("macOS desktop install reveals the app before the first missing pane and probes stay passive", async () => {
  const f = fixture();
  const npm = installer(f);
  const tool = AgentTool.DESKTOP;
  const install = command(tool);
  const lines: string[] = [];
  const finished = Promise.withResolvers<AgentToolInfo>();

  const bundle = join(f.dir, "Canopy Nightly.app");

  const paths = new Map([
    ["npm", npm.path],
    ["open", settingsOpener(f)],
  ]);

  f.state(tool, { platform: "macos", denied: true, screenRecording: "denied" });

  const manager = new AgentTools({
    dataDir: f.dir,
    probe: { which: (name) => paths.get(name) ?? null, platform: "darwin" },
    env: { ...f.env, CANOPY_DESKTOP_APP_PATH: bundle },
    send: (report) => {
      const info = report.tools?.find((item) => item.tool === tool);

      if (info?.install?.installId === install.installId && info.install.state !== "running")
        finished.resolve(create(AgentToolInfoSchema, info));
    },
    progress: (progress) => {
      lines.push(...(progress.lines ?? []));
    },
  });

  await manager.install(install);
  const installed = await finished.promise;

  expect(installed.install?.state).toBe("succeeded");
  expect(installed.installed).toBe(true);
  expect(installed.ready).toBe(false);
  expect(installed.detail).toContain("Allow Accessibility and Screen Recording");
  expect(lines).toContain(installed.detail);
  expect(installed.detail).toContain("Finder");
  expect(lines.join("\n")).not.toContain(f.dir);

  f.state(tool, { platform: "macos", screenRecording: "denied" });
  expect((await manager.probe()).tools?.find((item) => item.tool === tool)?.ready).toBe(false);
  f.state(tool, { platform: "macos", screenRecording: "granted" });
  expect((await manager.probe()).tools?.find((item) => item.tool === tool)?.ready).toBe(true);
  const opens = f.calls().filter((call) => call.tool === "open");

  expect(opens.map((call) => call.args)).toEqual([
    ["-g", "-R", bundle],
    [expect.stringMatching(/^x-apple\.systempreferences:.*\?Privacy_Accessibility$/)],
  ]);
  expect(opens.map((call) => call.privateEnv)).toEqual([false, false]);
  expect(f.calls().some((call) => call.args[0] === "permissions")).toBe(false);
  await manager.close();
});

test("macOS desktop repair still tries Screen Recording after Finder fails and gives manual steps", async () => {
  const f = fixture();
  const spec = agentToolSpec(AgentTool.DESKTOP);
  const npm = executable(join(f.dir, "npm"), "process.exit(1);");
  const lines: string[] = [];
  executable(join(managedPrefix(f.dir, spec), "bin", spec.executable), f.script(spec.tool));
  const open = settingsOpener(f, 1);
  const bundle = join(f.dir, "Canopy.app");
  f.state(spec.tool, { platform: "macos", screenRecording: "denied" });

  await installAgentTool({
    command: command(spec.tool),
    spec,
    npm,
    dataDir: f.dir,
    env: { ...f.env, CANOPY_DESKTOP_APP_PATH: bundle },
    platform: "darwin",
    which: (name) => (name === "open" ? open : null),
    emit: async (line) => {
      lines.push(line);
    },
  });

  expect(
    f
      .calls()
      .filter((call) => call.event === "start")
      .map((call) => call.args),
  ).toEqual([
    ["--version"],
    ["status"],
    ["-g", "-R", bundle],
    [expect.stringMatching(/^x-apple\.systempreferences:.*\?Privacy_ScreenCapture$/)],
  ]);
  expect(lines.some((line) => line.includes("Open System Settings → Privacy & Security"))).toBe(true);
  expect(lines.some((line) => line.includes("Allow Screen Recording"))).toBe(true);
  expect(lines.some((line) => line.includes("Finder") && line.includes("+"))).toBe(true);
  expect(lines.join("\n")).not.toContain(f.dir);
});

test("all AgentTools instances serialize npm recipes sharing their installation resources", async () => {
  const f = fixture();
  const npm = installer(f);
  const emit = async () => {};

  await Promise.all(
    [AgentTool.BROWSER, AgentTool.DESKTOP].map((tool) =>
      installAgentTool({
        command: command(tool),
        spec: agentToolSpec(tool),
        npm: npm.path,
        dataDir: f.dir,
        env: f.env,
        platform: "linux",
        emit,
      }),
    ),
  );

  expect(npm.calls().map((call) => call.event)).toEqual(["start", "end", "start", "end"]);
});

test("a successful npm exit is rejected when the package version or actual runtime is wrong", async () => {
  const f = fixture();
  const wrong = installer(f, "", () => 'console.log("0.0.1");');

  const input: AgentToolInstallInput = {
    command: command(),
    spec: agentToolSpec(AgentTool.BROWSER),
    npm: wrong.path,
    dataDir: f.dir,
    env: f.env,
    platform: "linux",
    emit: async () => {},
  };

  await expect(installAgentTool(input)).rejects.toThrow("expected version 0.43.0");
  const missing = installer(f);
  f.state(AgentTool.BROWSER, { ready: false, failure: "Chrome cannot launch" });
  await expect(installAgentTool({ ...input, npm: missing.path })).rejects.toThrow("Chrome cannot launch");
});

test("install status survives throwing and rejected reporting sinks, with redacted failure details", async () => {
  const f = fixture();
  const npm = installer(f);
  f.state(AgentTool.BROWSER, { ready: false, failure: "Missing worker-private-value provider-private-value" });
  let resolveFinished: (status: AgentToolInstallStatus) => void = () => {};

  const finished = new Promise<AgentToolInstallStatus>((resolve) => {
    resolveFinished = resolve;
  });

  const manager = new AgentTools({
    dataDir: f.dir,
    probe: { which: (name) => (name === "npm" ? npm.path : null), platform: "linux" },
    env: f.env,
    send: async (report) => {
      const install = report.tools?.find((tool) => tool.tool === AgentTool.BROWSER)?.install;

      if (install && install.state !== "running") resolveFinished(create(AgentToolInstallStatusSchema, install));
      throw new Error("disconnected report sink");
    },
    progress: () => {
      throw new Error("disconnected progress sink");
    },
  });

  await manager.install(command());
  const status = await finished;

  expect(status.state).toBe("failed");
  expect(status.error).not.toContain("worker-private-value");
  expect(status.error).not.toContain("provider-private-value");
  expect(manager.last?.tools?.find((tool) => tool.tool === AgentTool.BROWSER)?.ready).toBe(false);
});

test("npm command shims are resolved to typed package entries without a command shell", () => {
  const f = fixture();
  const shim = join(f.dir, "win", "npm.cmd");
  const entry = executable(join(f.dir, "win", "node_modules", "npm", "bin", "npm-cli.js"), "");
  writeFileSync(
    join(f.dir, "win", "node_modules", "npm", "package.json"),
    JSON.stringify({ bin: { npm: "bin/npm-cli.js" } }),
  );

  expect(resolveLauncher(shim, "npm")).toBe(entry);
  writeFileSync(
    join(f.dir, "win", "node_modules", "npm", "package.json"),
    JSON.stringify({ bin: { npm: "../../../payload.js" } }),
  );
  expect(resolveLauncher(shim, "npm")).toBe("");
});
