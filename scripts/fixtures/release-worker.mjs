/** Persistent Node 24 worker for scripts/release.test.ts so semantic-release loads once per worker. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Writable } from "node:stream";
import semanticRelease from "semantic-release";
import baseConfig from "../../release.config.mjs";
import { releasePinned } from "../semantic-release.mjs";

const strippedConfig = {
  ...baseConfig,
  plugins: baseConfig.plugins.filter((plugin) => !(Array.isArray(plugin) && plugin[0] === "@semantic-release/github")),
};

const baseEnv = { ...process.env };
const baseCwd = process.cwd();

function restoreEnv() {
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, baseEnv);
}

async function handleMessage(req) {
  if (req.kind === "shutdown") process.exit(0);
  const chunks = [];

  const capture = new Writable({
    write(chunk, _encoding, cb) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk));
      cb();
    },
  });

  const writeCapture = (chunk, encoding, callback) => {
    chunks.push(Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk));

    if (callback instanceof Function) callback();
    else if (encoding instanceof Function) encoding();

    return true;
  };

  const origStdout = process.stdout.write;
  const origStderr = process.stderr.write;
  process.stdout.write = writeCapture;
  process.stderr.write = writeCapture;
  restoreEnv();
  Object.assign(process.env, req.env);
  process.chdir(req.cwd);

  try {
    if (req.kind === "pinned") {
      const records = existsSync("releases.json") ? JSON.parse(readFileSync("releases.json", "utf8")) : [];
      const draft = existsSync("draft.json") ? JSON.parse(readFileSync("draft.json", "utf8")) : undefined;

      await releasePinned({
        dryRun: req.dry,
        ci: false,
        listReleases: () => [
          { tag_name: "v0.1.0", draft: false, prerelease: false },
          ...records,
          ...(draft && !records.some((release) => release.tag_name === draft.tag_name) ? [draft] : []),
        ],
        createDraft: (body) => writeFileSync("draft.json", JSON.stringify(body)),
      });
    } else {
      await semanticRelease(
        { ...strippedConfig, dryRun: req.dry, ci: false },
        { cwd: req.cwd, env: process.env, stdout: capture, stderr: capture },
      );
    }

    process.stdout.write = origStdout;
    process.stderr.write = origStderr;
    process.send({ id: req.id, ok: true, output: chunks.join("") });
  } catch (error) {
    process.stdout.write = origStdout;
    process.stderr.write = origStderr;
    const message = error instanceof Error ? error.stack || error.message : String(error);
    process.send({ id: req.id, ok: false, output: `${chunks.join("")}\n${message}` });
  } finally {
    process.stdout.write = origStdout;
    process.stderr.write = origStderr;
    process.chdir(baseCwd);
    restoreEnv();
  }
}

process.on("message", (req) => {
  void handleMessage(req);
});
