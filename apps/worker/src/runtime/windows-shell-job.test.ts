import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createWindowsJob } from "@canopy/process-governor";
import { tempDirs } from "@canopy/testing";
import { runShellInput, SHELL_STOPPED_REASON } from "./shell-process.ts";
import { shellProcessIdentity } from "./shell-process-identity.ts";
import { shellRealPath, threadShellEnvironment } from "./thread-shell-environment.ts";
import { startShellProcess } from "./thread-shell-process.ts";
import { powerShell } from "./thread-shell-protocol.ts";
import { startWindowsShell, startWindowsTransport, type WindowsShell } from "./windows-shell-job.ts";
import launcher from "./windows-shell-launcher.js.txt" with { type: "text" };

const windows = test.skipIf(process.platform !== "win32");
const compiledWorker = process.env["CANOPY_TEST_WINDOWS_SHELL_WORKER"];
const makeDir = tempDirs();
const bun = process.execPath;
const MiB = 1024 * 1024;
const ALLOCATION = 256 * MiB;

// CI can inherit a console outside the job. Allocate one after assignment so the job
// contains a real console host, just as it can when the worker starts without a console.
const allocateConsole = `
Add-Type -Name ConsoleFixture -Namespace Canopy -MemberDefinition '
  [DllImport("kernel32.dll")] public static extern bool FreeConsole();
  [DllImport("kernel32.dll")] public static extern bool AllocConsole();
  [DllImport("kernel32.dll")] public static extern bool QueryInformationJobObject(
    IntPtr job, int type, [Out] byte[] data, int length, IntPtr returned);'
function Get-FixtureProcessCount {
  $stats = [byte[]]::new(48)
  if (![Canopy.ConsoleFixture]::QueryInformationJobObject([IntPtr]::Zero, 1, $stats, 48, [IntPtr]::Zero)) { exit 1 }
  [BitConverter]::ToUInt32($stats, 40)
}
if ((Get-FixtureProcessCount) -eq 1) {
  [void][Canopy.ConsoleFixture]::FreeConsole()
  if (![Canopy.ConsoleFixture]::AllocConsole()) { exit 1 }
}
$startupCount = Get-FixtureProcessCount
`;

// Starts a process that keeps the command's stdout open and outlives its parent, then records both PIDs.
const leaveDescendant = `
const { spawn } = require("node:child_process");
const { writeFileSync } = require("node:fs");
const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit", detached: true });
child.unref();
console.log("left a descendant");
writeFileSync(process.argv[2], process.pid + " " + child.pid);
if (process.argv[3] === "exit") process.exit(0);
setInterval(() => {}, 1000);
`;

// Waits for the end of its input, so the test can put it into a job before it allocates.
const allocate = `
process.stdin.on("data", () => {});
process.stdin.on("end", () => {
  console.log("started");
  const block = Buffer.alloc(Number(process.argv[2]));
  block.fill(1);
  console.log("allocated", block.length);
});
`;

function fixture(source: string) {
  const dir = makeDir("canopy-windows-shell-");
  const script = join(dir, "fixture.js");
  writeFileSync(script, source);

  return { dir, script, pids: join(dir, "pids.txt") };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
}

async function until(done: () => boolean, timeoutMs = 20_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;

  while (!done()) {
    if (Date.now() > deadline) return false;
    await Bun.sleep(50);
  }

  return true;
}

async function recordedPids(file: string): Promise<number[]> {
  expect(await until(() => existsSync(file) && readFileSync(file, "utf8").includes(" "))).toBe(true);

  return readFileSync(file, "utf8").split(" ").map(Number);
}

const run = (command: string, cwd: string, signal = new AbortController().signal) =>
  runShellInput(command, cwd, signal, () => {}, 60_000);

async function collect(shell: WindowsShell): Promise<{ code: number | null; output: string }> {
  const chunks: Buffer[] = [];
  shell.child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
  shell.child.stderr.on("data", (chunk: Buffer) => chunks.push(chunk));
  const code = await new Promise<number | null>((resolve) => shell.child.once("close", resolve));
  await shell.release();

  return { code, output: Buffer.concat(chunks).toString() };
}

/** One runtime alone in a job with this limit: the allocation starts only after the assignment. */
async function allocateInJob(script: string, memoryBytes: number) {
  const job = createWindowsJob(memoryBytes);
  const child = spawn(bun, [script, String(ALLOCATION)], { stdio: ["pipe", "pipe", "pipe"] });
  const chunks: Buffer[] = [];

  try {
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => chunks.push(chunk));
    const closed = new Promise<number | null>((resolve) => child.once("close", resolve));

    job.assign(child.pid!);
    child.stdin.end();

    return { code: await closed, output: Buffer.concat(chunks).toString(), peak: job.peakMemoryBytes() };
  } finally {
    job.terminate();
    job.close();
  }
}

windows(
  "PowerShell keeps its console across commands but still closes a job with a surviving child",
  async () => {
    const workspace = makeDir("canopy-windows-shell-");
    const cwd = shellRealPath(workspace);
    const expected = realpathSync.native(workspace);
    const protocol = powerShell();

    const shell = join(
      process.env["SystemRoot"] || "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );

    protocol.init += protocol.input("console", allocateConsole, cwd);

    const session = startShellProcess({
      shell,
      protocol,
      command: [shell, ...protocol.args],
      env: threadShellEnvironment(cwd),
      cwd,
      separateStderr: true,
    });

    const signal = AbortSignal.timeout(20_000);

    try {
      const first = await session.run("$saved = (Get-Location).Path; Write-Output $startupCount", signal, cwd);
      expect(first).toMatchObject({ exitCode: 0, cwd: expected });
      expect(first.output.trim()).toBe("2");
      const next = await session.run("Write-Output $saved", signal, cwd);
      expect(next.exitCode).toBe(0);
      expect(next.output.trim()).toBe(expected);

      const leaveChild = `
        $child = Start-Process powershell.exe -NoNewWindow -PassThru -ArgumentList '-NoProfile -Command Start-Sleep 60'
        Set-Content -Path child.pid -Value $child.Id
      `;

      const failure = await session.run(leaveChild, signal, cwd).then(
        () => undefined,
        (error: Error) => error,
      );

      expect(signal.aborted).toBe(false);
      expect(failure?.message).toContain("The shell session ended");
      const pid = Number(readFileSync(join(cwd, "child.pid"), "utf8"));
      expect(pid).toBeGreaterThan(0);
      expect(await until(() => !alive(pid))).toBe(true);
    } finally {
      await session.close();
    }
  },
  30_000,
);

windows(
  "cmd.exe reads the owner command as typed, in its directory, with the device environment and no input",
  async () => {
    const dir = makeDir("canopy-windows-shell-");
    process.env["CANOPY_SHELL_TEST"] = "hidden";
    process.env["OWNER_SHELL_TEST"] = "visible";

    try {
      const quoted = await run('echo "a b" ^& c & exit /b 7', dir);

      expect(quoted).toMatchObject({ status: "completed", exitCode: 7 });
      expect(quoted.output.trim()).toBe('"a b" & c');

      // findstr reads its input: it returns at once only when that input is already at its end.
      const context = await run("cd & echo [%CANOPY_SHELL_TEST%] [%OWNER_SHELL_TEST%] [%BUN_BE_BUN%] & findstr x", dir);

      expect(context).toMatchObject({ status: "completed", exitCode: 1 });
      expect(context.output.toLowerCase()).toContain(dir.toLowerCase());
      expect(context.output).toContain("[%CANOPY_SHELL_TEST%] [visible] [%BUN_BE_BUN%]");
    } finally {
      delete process.env["CANOPY_SHELL_TEST"];
      delete process.env["OWNER_SHELL_TEST"];
    }
  },
  30_000,
);

windows(
  "a command that exits while a descendant holds its output returns at once and the descendant ends",
  async () => {
    const { dir, script, pids } = fixture(leaveDescendant);
    const result = await run(`"${bun}" "${script}" "${pids}" exit`, dir);

    expect(result).toMatchObject({ status: "completed", exitCode: 0 });
    expect(result.output).toContain("left a descendant");
    const [, descendant] = await recordedPids(pids);

    expect(await until(() => !alive(descendant!))).toBe(true);
  },
  // Without the job the result waits for the descendant, which never exits.
  30_000,
);

windows(
  "Stop ends a running command together with a descendant that left its process tree",
  async () => {
    const { dir, script, pids } = fixture(leaveDescendant);
    const controller = new AbortController();
    const pending = run(`"${bun}" "${script}" "${pids}"`, dir, controller.signal);
    const [command, descendant] = await recordedPids(pids);

    expect(alive(command!) && alive(descendant!)).toBe(true);
    controller.abort();
    const result = await pending;

    expect(result).toMatchObject({ status: "interrupted", reason: SHELL_STOPPED_REASON });
    expect(await until(() => !alive(command!) && !alive(descendant!))).toBe(true);
  },
  30_000,
);

windows(
  "a worker that dies takes its running command and every descendant with it",
  async () => {
    const { dir, script, pids } = fixture(leaveDescendant);
    const entry = join(dir, "worker.ts");

    writeFileSync(
      entry,
      `import { runShellInput } from ${JSON.stringify(pathToFileURL(join(import.meta.dir, "shell-process.ts")).href)};
       await runShellInput(process.argv[2], process.argv[3], new AbortController().signal, () => {});`,
    );

    const command = `"${bun}" "${script}" "${pids}"`;

    // The dead worker cannot remove its launcher directory; keep it inside this test's directory.
    const worker = Bun.spawn([bun, entry, command, dir], {
      env: { ...process.env, TEMP: dir, TMP: dir },
      stdio: ["ignore", "ignore", "ignore"],
    });

    try {
      const [fixtureProcess, descendant] = await recordedPids(pids);

      expect(alive(fixtureProcess!) && alive(descendant!)).toBe(true);
      worker.kill();
      await worker.exited;

      expect(await until(() => !alive(fixtureProcess!) && !alive(descendant!))).toBe(true);
    } finally {
      worker.kill();
    }
  },
  30_000,
);

windows(
  "a job refuses memory beyond its limit, and the same allocation fits under a wider one",
  async () => {
    const { script } = fixture(allocate);
    const wide = await allocateInJob(script, 640 * MiB);

    expect(wide.output).toContain(`allocated ${ALLOCATION}`);
    expect(wide.code).toBe(0);
    expect(wide.peak).toBeGreaterThan(ALLOCATION);

    // The measured peak is the runtime's own memory plus the allocation. Half the allocation less
    // leaves room for the runtime to start and none for the allocation to succeed.
    const capped = await allocateInJob(script, wide.peak! - ALLOCATION / 2);

    expect(capped.output).toContain("started");
    expect(capped.output).not.toContain("allocated");
    expect(capped.code).not.toBe(0);
  },
  60_000,
);

windows(
  "a missing working directory is reported as a shell that could not start",
  async () => {
    const dir = makeDir("canopy-windows-shell-");
    const result = await run("echo ran", join(dir, "missing"));

    expect(result.status).toBe("failed");
    expect(result.reason).toContain("The shell could not start");
    expect(result.output).toBe("");
    expect(result.exitCode).toBeUndefined();
  },
  30_000,
);

windows(
  "a running process has the identity that earlier workers recorded through PowerShell",
  () => {
    const recorded = Bun.spawnSync([
      "powershell.exe",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `(Get-Process -Id ${process.pid}).StartTime.ToUniversalTime().Ticks`,
    ]);

    expect(recorded.exitCode).toBe(0);
    expect(shellProcessIdentity(process.pid)).toBe(recorded.stdout.toString().trim());
  },
  30_000,
);

test.skipIf(process.platform !== "win32" || !compiledWorker)(
  "the released worker binary hosts the launcher",
  async () => {
    const dir = makeDir("canopy-windows-shell-");
    const command = 'echo "from the binary" & exit /b 7';

    const result = await collect(
      startWindowsShell({ command, cwd: dir, env: process.env }, { launcher: compiledWorker! }),
    );

    expect(result.output.trim()).toBe('"from the binary"');
    expect(result.code).toBe(7);
  },
  30_000,
);

test("the launcher runs nothing when its input ends before the whole command arrived", async () => {
  const dir = makeDir("canopy-windows-shell-");
  const marker = join(dir, "ran.txt");
  const shell = process.platform === "win32" ? (process.env["COMSPEC"] ?? "cmd.exe") : "/bin/sh";

  const args =
    process.platform === "win32" ? ["/d", "/s", "/c", `"echo ran> "${marker}""`] : ["-c", `echo ran > '${marker}'`];

  const gate = JSON.stringify({ file: shell, args, cwd: dir, env: process.env });

  const child = spawn(bun, ["-e", launcher, "no-shell-token"], { stdio: ["pipe", "pipe", "pipe"] });
  const report: Buffer[] = [];

  child.stderr.on("data", (chunk: Buffer) => report.push(chunk));
  // A worker that died mid-write leaves a document without its end.
  child.stdin.end(gate.slice(0, -1));
  const code = await new Promise<number | null>((resolve) => child.once("close", resolve));

  expect(code).toBe(1);
  expect(Buffer.concat(report).toString()).toBe("no-shell-token");
  expect(existsSync(marker)).toBe(false);
});

test("the SSH launcher waits for the job gate and passes the first command through unchanged", async () => {
  const { dir, script } = fixture(`
    require("node:fs").writeFileSync("started", "yes");
    process.stdin.pipe(process.stdout);
  `);

  const gate = JSON.stringify({ command: [bun, script], cwd: dir, env: { SystemRoot: process.env["SystemRoot"] } });
  const marker = join(dir, "started");

  async function send(input: string) {
    const child = startWindowsTransport();
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    const closed = new Promise<number | null>((resolve) => child.once("close", resolve));
    child.stdin.write(gate.slice(0, 3));
    child.stdin.end(gate.slice(3) + input);

    return { exit: await closed, output: Buffer.concat(chunks).toString() };
  }

  expect(await send("")).toEqual({ exit: 1, output: "" });
  expect(existsSync(marker)).toBe(false);
  expect(await send("\nfirst\nsecond\n")).toEqual({ exit: 0, output: "first\nsecond\n" });
  expect(existsSync(marker)).toBe(true);
});
