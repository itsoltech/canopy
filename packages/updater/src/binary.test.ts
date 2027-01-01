import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as posix from "./posix-lock.ts";
import { acquireBinaryUpdateLock } from "./binary-lock.ts";
import * as records from "./binary-record.ts";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { confirmStartup, readUpdateRecord, rollbackBinary, stageBinaryUpdate, superviseBinary } from "./binary.ts";
import { whenIdle } from "./idle.ts";
import { ReleaseSource, type ReleaseAsset } from "./release.ts";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

const oldBinary = '#!/bin/sh\nprintf "1.0.0\\n"\n';

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "canopy-updater-"));
  directories.push(dir);
  const binaryPath = join(dir, "canopy-worker");
  await writeFile(binaryPath, oldBinary, { mode: 0o700 });

  return binaryPath;
}

function artifact(bytes: string): ReleaseAsset {
  return {
    app: "worker",
    os: "linux",
    arch: "x64",
    name: "canopy-worker-linux-x64",
    url: "https://example.com/worker",
    sha256: createHash("sha256").update(bytes).digest("hex"),
    size: Buffer.byteLength(bytes),
  };
}

async function* chunks(bytes: string) {
  yield Buffer.from(bytes);
}

describe.skipIf(process.platform === "win32")("binary update and independent rollback watchdog", () => {
  test("atomically replaces a verified executable, keeps .bak and persists post-start success", async () => {
    const binaryPath = await fixture(),
      next = '#!/bin/sh\nprintf "2.0.0\\n"\n';

    await stageBinaryUpdate({
      binaryPath,
      currentVersion: "1.0.0",
      version: "2.0.0",
      commandId: "update-1",
      asset: artifact(next),
      chunks: chunks(next),
    });
    expect(await readFile(`${binaryPath}.bak`, "utf8")).toBe(oldBinary);
    const process = Bun.spawn([binaryPath], { stdout: "pipe" });
    expect(await new Response(process.stdout).text()).toBe("2.0.0\n");
    expect(await process.exited).toBe(0);
    await confirmStartup(binaryPath, "2.0.0");
    expect(await readUpdateRecord(binaryPath)).toMatchObject({ commandId: "update-1", state: "succeeded" });
  });
  test("a pending database migration keeps the installed gateway until startup confirmation", async () => {
    const binaryPath = await fixture();
    const backup = binaryPath + ".bak";
    const installed = "2.0.0";
    await writeFile(backup, oldBinary);
    await writeFile(binaryPath, installed);

    const pending: records.UpdateRecord = {
      commandId: "legacy-migration",
      previousVersion: "1.0.0",
      version: "2.0.0",
      state: "migrating_database",
      reason: "",
    };

    await writeFile(binaryPath + ".update.json", JSON.stringify(pending));
    await rollbackBinary(binaryPath, "startup timeout");
    await records.clearUpdateResult(binaryPath);
    expect(await readFile(binaryPath, "utf8")).toBe(installed);
    expect(await readFile(backup, "utf8")).toBe(oldBinary);
    expect(await readUpdateRecord(binaryPath)).toEqual(pending);
    await confirmStartup(binaryPath, pending.version);
    expect(await readUpdateRecord(binaryPath)).toEqual({ ...pending, state: "succeeded" });
  });
  test("a killed staging process releases its kernel lock and its partial download is reclaimed", async () => {
    const binaryPath = await fixture();
    const next = "#!/bin/sh\nexit 0\n";

    const options = {
      binaryPath,
      currentVersion: "1.0.0",
      version: "2.0.0",
      commandId: "retry",
      asset: artifact(next),
    };

    const locked = Promise.withResolvers<void>();

    const child = Bun.spawn(
      [
        process.execPath,
        "-e",
        `
      import { stageBinaryUpdate } from ${JSON.stringify(import.meta.resolve("./binary.ts"))};
      await stageBinaryUpdate({
        ...${JSON.stringify(options)},
        chunks: (async function* () {
          yield Buffer.from("#!");
          process.send("downloading");
          await Bun.stdin.text();
        })(),
      });
    `,
      ],
      {
        ipc(message) {
          if (message === "downloading") locked.resolve();
        },
        stdin: "pipe",
        stderr: "pipe",
      },
    );

    try {
      await Promise.race([
        locked.promise,
        child.exited.then(async () => {
          throw new Error("Updater exited before staging: " + (await new Response(child.stderr).text()));
        }),
      ]);
      await expect(stageBinaryUpdate({ ...options, chunks: chunks(next) })).rejects.toMatchObject({ code: "EEXIST" });
      expect(await readFile(binaryPath, "utf8")).toBe(oldBinary);
      expect(await readUpdateRecord(binaryPath)).toBeUndefined();
      expect((await fs.readdir(dirname(binaryPath))).filter((name) => name.endsWith(".next"))).toHaveLength(1);
    } finally {
      child.kill("SIGKILL");
      await child.exited;
    }

    const abandoned = `${binaryPath}.${crypto.randomUUID()}.backup`;
    const unrelated = `${binaryPath}.keep.next`;
    await writeFile(abandoned, "partial backup");
    await writeFile(unrelated, "keep");
    await stageBinaryUpdate({ ...options, chunks: chunks(next) });
    expect(await readFile(binaryPath, "utf8")).toBe(next);
    expect(await readFile(`${binaryPath}.bak`, "utf8")).toBe(oldBinary);
    expect(await readFile(unrelated, "utf8")).toBe("keep");
    expect((await fs.readdir(dirname(binaryPath))).sort()).toEqual([
      "canopy-worker",
      "canopy-worker.bak",
      "canopy-worker.keep.next",
      "canopy-worker.update.json",
    ]);
  });

  test("an anonymous O_EXCL marker survives same-boot retries and is retired after a witnessed reboot", async () => {
    const binaryPath = await fixture();
    const path = binaryPath + ".update.lock";
    const old = await fs.open(path, "wx", 0o600);
    const next = "#!/bin/sh\nexit 0\n";

    const options = {
      binaryPath,
      currentVersion: "1.0.0",
      version: "2.0.0",
      commandId: "legacy",
      asset: artifact(next),
    };

    try {
      await expect(stageBinaryUpdate({ ...options, chunks: chunks(next) })).rejects.toThrow("reboot the host");
      await expect(stageBinaryUpdate({ ...options, chunks: chunks(next) })).rejects.toMatchObject({ code: "EEXIST" });
      expect((await fs.lstat(path)).ino).toBe((await old.stat()).ino);
    } finally {
      await old.close();
    }

    const reboot = spyOn(posix, "hostBootId").mockReturnValue(crypto.randomUUID());

    try {
      await stageBinaryUpdate({ ...options, chunks: chunks(next) });
    } finally {
      reboot.mockRestore();
    }

    expect(await readFile(binaryPath, "utf8")).toBe(next);
    expect(await readFile(binaryPath + ".bak", "utf8")).toBe(oldBinary);
  });

  test("a prior-boot witness cannot retire a different legacy writer's marker at the same path", async () => {
    const binaryPath = await fixture();
    const path = binaryPath + ".update.lock";
    await writeFile(path, "", { flag: "wx" });

    const attempt = () => {
      using _lock = acquireBinaryUpdateLock(binaryPath);
    };

    expect(attempt).toThrow("reboot the host");
    await fs.unlink(path);
    const newWriter = await fs.open(path, "wx", 0o600);
    const reboot = spyOn(posix, "hostBootId").mockReturnValue(crypto.randomUUID());

    try {
      expect(attempt).toThrow("reboot the host");
      expect((await fs.lstat(path)).ino).toBe((await newWriter.stat()).ino);
    } finally {
      reboot.mockRestore();
      await newWriter.close();
    }
  });

  test("cleanup leaves a replacement owner's lock intact", async () => {
    const binaryPath = await fixture();
    const path = binaryPath + ".update.lock";
    const next = "#!/bin/sh\nexit 0\n";
    let replacement: Disposable | undefined;

    async function* replaceLock() {
      await fs.rename(path, path + ".displaced");
      replacement = acquireBinaryUpdateLock(binaryPath);
      yield Buffer.from("corrupt");
    }

    try {
      await expect(
        stageBinaryUpdate({
          binaryPath,
          currentVersion: "1.0.0",
          version: "2.0.0",
          commandId: "displaced",
          asset: artifact(next),
          chunks: replaceLock(),
        }),
      ).rejects.toThrow("size");
      expect(() => {
        using _unexpected = acquireBinaryUpdateLock(binaryPath);
      }).toThrow("Another binary update");
    } finally {
      replacement?.[Symbol.dispose]();
    }
  });

  test("the authoritative record is read under the lock before cleanup or a second stage", async () => {
    const binaryPath = await fixture();
    const backup = `${binaryPath}.${crypto.randomUUID()}.backup`;
    await writeFile(backup, "pending backup");
    const next = "#!/bin/sh\nexit 0\n";
    await records.recordUpdate(binaryPath, {
      commandId: "first",
      previousVersion: "1.0.0",
      version: "1.5.0",
      state: "restarting",
      reason: "",
    });
    const read = records.readUpdateRecord;

    const reading = spyOn(records, "readUpdateRecord").mockImplementation((path) => {
      expect(() => {
        using _probe = acquireBinaryUpdateLock(binaryPath);
      }).toThrow("Another binary update");

      return read(path);
    });

    try {
      await expect(
        stageBinaryUpdate({
          binaryPath,
          currentVersion: "1.0.0",
          version: "2.0.0",
          commandId: "second",
          asset: artifact(next),
          chunks: chunks(next),
        }),
      ).rejects.toThrow("already awaiting a successful restart");
      expect(reading).toHaveBeenCalledWith(binaryPath);
    } finally {
      reading.mockRestore();
    }

    expect(await readFile(binaryPath, "utf8")).toBe(oldBinary);
    expect(await readFile(backup, "utf8")).toBe("pending backup");
  });

  test("rejects SHA/size mismatches and downgrades without changing the current executable", async () => {
    const binaryPath = await fixture(),
      next = "#!/bin/sh\nexit 0\n";

    const options = { binaryPath, currentVersion: "1.0.0", version: "2.0.0", commandId: "update-2" };
    await expect(
      stageBinaryUpdate({ ...options, asset: { ...artifact(next), sha256: "0".repeat(64) }, chunks: chunks(next) }),
    ).rejects.toThrow("SHA-256");
    await expect(
      stageBinaryUpdate({ ...options, asset: { ...artifact(next), size: 1 }, chunks: chunks(next) }),
    ).rejects.toThrow("size");
    await expect(
      stageBinaryUpdate({ ...options, version: "0.9.0", asset: artifact(next), chunks: chunks(next) }),
    ).rejects.toThrow("Downgrade");
    await expect(
      stageBinaryUpdate({
        ...options,
        version: "0.9.0",
        asset: artifact(next),
        chunks: chunks(next),
        allowDowngrade: true,
      }),
    ).rejects.toThrow("older than");
    expect(await readFile(binaryPath, "utf8")).toBe(oldBinary);
    expect(await readUpdateRecord(binaryPath)).toBeUndefined();
  });
  test.each(["ahead", "identical", "behind", "diverged", "missing"])(
    "cross-channel binary staging requires forward ancestry from a custom mirror (%s)",
    async (status) => {
      const binaryPath = await fixture();
      const next = "#!/bin/sh\nexit 0\n";
      const currentVersion = "2.0.0-nightly.4";
      const version = "2.0.0-beta.3";
      const commit = "a".repeat(40);
      const baseUrl = "https://release.fixture/canopy";

      const source = new ReleaseSource({
        baseUrl,
        fetch: async (input) => {
          expect(String(input)).toBe(`${baseUrl}/compare/v${currentVersion}...${commit}?per_page=1`);

          return status === "missing" ? new Response(null, { status: 404 }) : Response.json({ status });
        },
      });

      const staged = stageBinaryUpdate({
        binaryPath,
        currentVersion,
        version,
        commit,
        commandId: "cross-channel",
        asset: artifact(next),
        chunks: chunks(next),
        source,
        allowDowngrade: true,
      });

      if (status === "ahead" || status === "identical") {
        await staged;
        expect(await readFile(binaryPath, "utf8")).toBe(next);
      } else {
        await expect(staged).rejects.toThrow("cannot be verified");
        expect(await readFile(binaryPath, "utf8")).toBe(oldBinary);
        expect(await readUpdateRecord(binaryPath)).toBeUndefined();
      }
    },
  );
  test("restores .bak when the new executable exits before connecting", async () => {
    const binaryPath = await fixture(),
      next = "#!/bin/sh\nexit 23\n";

    await stageBinaryUpdate({
      binaryPath,
      currentVersion: "1.0.0",
      version: "2.0.0",
      commandId: "failure",
      asset: artifact(next),
      chunks: chunks(next),
    });
    expect(await superviseBinary({ binaryPath, args: [], startupTimeoutMs: 200, pollMs: 10 })).toBe(0);
    expect(await readFile(binaryPath, "utf8")).toBe(oldBinary);
    expect(await readUpdateRecord(binaryPath)).toMatchObject({
      state: "failed",
      reason: expect.stringContaining("exit 23"),
    });
  });
  test("a confirmed update can apply the next one: its restart request is not rolled back", async () => {
    const binaryPath = await fixture();
    const updater = JSON.stringify(import.meta.resolve("./binary.ts"));
    const executable = JSON.stringify(binaryPath);

    // Both children use the production writer; shell redirection exposes a truncated record to the watchdog.
    const v3 = `#!${process.execPath}
import { confirmStartup } from ${updater};
await confirmStartup(${executable}, "3.0.0");
process.exit(0);
`;

    const v2 = `#!${process.execPath}
import { confirmStartup, stageBinaryUpdate, UPDATE_RESTART_EXIT_CODE } from ${updater};
await confirmStartup(${executable}, "2.0.0");
await stageBinaryUpdate({
  binaryPath: ${executable}, currentVersion: "2.0.0", version: "3.0.0", commandId: "u2",
  asset: ${JSON.stringify(artifact(v3))},
  chunks: (async function* () { yield Buffer.from(${JSON.stringify(v3)}); })(),
});
process.exit(UPDATE_RESTART_EXIT_CODE);
`;

    await stageBinaryUpdate({
      binaryPath,
      currentVersion: "1.0.0",
      version: "2.0.0",
      commandId: "u1",
      asset: artifact(v2),
      chunks: chunks(v2),
    });
    expect(await superviseBinary({ binaryPath, args: [], startupTimeoutMs: 2_000, pollMs: 10 })).toBe(0);
    expect(await readFile(binaryPath, "utf8")).toBe(v3);
    expect(await readUpdateRecord(binaryPath)).toMatchObject({ commandId: "u2", version: "3.0.0", state: "succeeded" });
  });
  test("a reader keeps the pending record while startup confirmation has written only half its replacement", async () => {
    const binaryPath = await fixture();
    const next = "#!/bin/sh\nexit 0\n";
    await stageBinaryUpdate({
      binaryPath,
      currentVersion: "1.0.0",
      version: "2.0.0",
      commandId: "confirmation",
      asset: artifact(next),
      chunks: chunks(next),
    });
    const interrupted = Promise.withResolvers<string>();
    const resume = Promise.withResolvers<void>();
    const open = fs.open;

    const opening = spyOn(fs, "open").mockImplementation(async (path, flags, mode) => {
      const file = await open(path, flags, mode);

      if (String(path).startsWith(`${binaryPath}.update.`)) {
        const write = file.writeFile.bind(file);
        spyOn(file, "writeFile").mockImplementation(async (data, options) => {
          const json = String(data);
          const middle = Math.floor(json.length / 2);
          await write(json.slice(0, middle), options);
          interrupted.resolve(String(path));
          await resume.promise;
          await write(json.slice(middle), options);
        });
      }

      return file;
    });

    const confirmation = confirmStartup(binaryPath, "2.0.0");

    try {
      const temp = await Promise.race([
        interrupted.promise,
        confirmation.then(() => {
          throw new Error("Confirmation completed without reaching the write barrier");
        }),
      ]);

      const partial = await readFile(temp, "utf8");
      expect(() => JSON.parse(partial)).toThrow(SyntaxError);
      expect(await readUpdateRecord(binaryPath)).toMatchObject({ commandId: "confirmation", state: "restarting" });
    } finally {
      resume.resolve();

      try {
        await confirmation;
      } finally {
        opening.mockRestore();
      }
    }

    expect(await readUpdateRecord(binaryPath)).toMatchObject({ commandId: "confirmation", state: "succeeded" });
  });
  test("a torn authoritative record is an error, rather than an absent or confirmed update", async () => {
    const binaryPath = await fixture();
    expect(await readUpdateRecord(binaryPath)).toBeUndefined();
    await writeFile(`${binaryPath}.update.json`, '{"commandId":"torn","state":');
    await expect(readUpdateRecord(binaryPath)).rejects.toBeInstanceOf(SyntaxError);
  });
  test("restores .bak when the new executable never becomes healthy", async () => {
    const binaryPath = await fixture(),
      next = "#!/bin/sh\nexec sleep 30\n";

    await stageBinaryUpdate({
      binaryPath,
      currentVersion: "1.0.0",
      version: "2.0.0",
      commandId: "timeout",
      asset: artifact(next),
      chunks: chunks(next),
    });
    expect(await superviseBinary({ binaryPath, args: [], startupTimeoutMs: 70, pollMs: 10 })).toBe(0);
    expect(await readUpdateRecord(binaryPath)).toMatchObject({
      state: "failed",
      reason: expect.stringContaining("deadline"),
    });
  });
  test("waits for idle with an admission barrier; timeout does not interrupt work; explicit force bypasses waiting", async () => {
    let active = true,
      draining = false,
      applied = 0;

    const waiting = Promise.withResolvers<void>();

    const pending = whenIdle({
      idle: () => !active,
      drain: (v) => (draining = v),
      waiting: async () => waiting.resolve(),
      apply: async () => {
        expect(draining).toBe(true);
        applied++;
      },
      pollMs: 5,
      maxWaitMs: 1000,
    });

    await waiting.promise;
    expect(draining).toBe(true);
    expect(applied).toBe(0);
    active = false;
    await pending;
    expect(applied).toBe(1);
    expect(draining).toBe(false);
    await expect(
      whenIdle({
        idle: () => false,
        drain: (v) => (draining = v),
        waiting: async () => {},
        apply: async () => {
          applied++;
        },
        pollMs: 5,
        maxWaitMs: 10,
      }),
    ).rejects.toThrow("deferred");
    expect(applied).toBe(1);
    expect(draining).toBe(false);
    await whenIdle({
      idle: () => false,
      drain: (v) => (draining = v),
      waiting: async () => {},
      apply: async () => {
        applied++;
      },
      force: true,
    });
    expect(applied).toBe(2);
  });
});
