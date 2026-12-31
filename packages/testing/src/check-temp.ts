/**
 * `bun run check:tmp [bun test arguments]`: runs the tests with a private TMPDIR and fails when they leave a temp
 * directory of theirs there (`canopy-*`: a test, or a process it started, that does not clean up). Private, so other runs on the machine writing to
 * /tmp at the same time do not count; new /tmp/canopy-* entries made meanwhile are listed as a hint only (live
 * recordings, CANOPY_LIVE_RECORD_DIR, are kept on purpose under fixed names).
 */
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dockerAvailable } from "../../db/src/testing.ts";
import { startTestPostgresServer } from "../../db/src/testing-server.ts";

const shared = tmpdir();
const ours = (name: string) => name.startsWith("canopy-");
const before = new Set(readdirSync(shared).filter(ours));
const tmp = mkdtempSync(join(shared, "canopy-tmpcheck-"));

const skipPostgres = process.env["CANOPY_TEST_NO_POSTGRES"] === "1";

async function runTests(): Promise<number> {
  const postgres = dockerAvailable && !skipPostgres ? await startTestPostgresServer() : undefined;
  const descriptor = join(tmp, ".canopy-test-postgres-port");

  try {
    // The private TMPDIR already reaches fixtures. Keep test infrastructure out of provider environments.
    if (postgres) writeFileSync(descriptor, String(postgres.port), { mode: 0o600 });

    const proc = Bun.spawn([process.execPath, "test", ...process.argv.slice(2)], {
      env: { ...process.env, TMPDIR: tmp },
      stdio: ["inherit", "inherit", "inherit"],
    });

    for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => proc.kill(signal));

    return await proc.exited;
  } finally {
    await postgres?.stop();
    rmSync(descriptor, { recursive: true, force: true });
  }
}

let code = 1;

try {
  code = await runTests();

  // Harness CLIs keep their own runtime files in TMPDIR (sockets, compile caches, sandbox mount targets): not ours.
  const all = readdirSync(tmp);
  const left = all.filter(ours);
  const others = all.filter((name) => !ours(name));
  const meanwhile = readdirSync(shared).filter((name) => ours(name) && !before.has(name) && join(shared, name) !== tmp);

  if (others.length > 0)
    console.warn(`\ncheck:tmp: left by the tools the tests ran (not checked): ${others.join(", ")}`);

  if (meanwhile.length > 0)
    console.warn(`\ncheck:tmp: new in ${shared} during the run (maybe other runs'): ${meanwhile.join(", ")}`);

  if (left.length > 0) {
    console.error(
      `\ncheck:tmp: the tests left ${left.length} entr${left.length === 1 ? "y" : "ies"} in their temp dir: ${left.join(", ")}`,
    );
    code = 1;
  } else console.log(`\ncheck:tmp: nothing left in the temp dir`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

process.exit(code);
