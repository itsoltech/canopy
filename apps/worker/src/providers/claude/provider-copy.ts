import { forkSession } from "@anthropic-ai/claude-agent-sdk";
import {
  closeSync,
  createReadStream,
  createWriteStream,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  readSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { pipeline } from "node:stream/promises";
import { copiedFiles, PrivateCopy, removeCopy } from "../../import/copy.ts";
import { openSource, prefixSha, sourceStat } from "../../import/read.ts";
import { sessionFilesIn } from "../../thread-transfer/sessions.ts";
import type { claudeRuntime } from "./session-runtime.ts";
import { transcriptPath } from "./transcript.ts";

function* contents(root: string, path: string) {
  const fd = openSource({ root, path });

  try {
    const buffer = Buffer.alloc(64 * 1024);

    for (let n = readSync(fd, buffer); n > 0; n = readSync(fd, buffer)) yield buffer.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

/** Fork in private staging so the SDK never mutates the source account or opens its other sessions. */
export async function copyClaudeSession(
  runtime: ReturnType<typeof claudeRuntime>,
  root: string,
  home: string,
  id: string,
) {
  if ((await sessionFilesIn(home, "claude", id)).length) return;
  const files = await sessionFilesIn(root, "claude", id);

  if (files.length !== 1 || basename(files[0]!) !== id + ".jsonl") return;
  const rel = files[0]!;
  const source = { root, path: join(root, rel) };
  const temp = mkdtempSync(join(tmpdir(), "canopy-switch-claude-"));

  try {
    const staged = join(temp, rel);
    mkdirSync(dirname(staged), { recursive: true, mode: 0o700 });
    const fd = openSource(source);
    const before = fstatSync(fd);

    if (before.nlink !== 1) {
      closeSync(fd);

      return;
    }

    await pipeline(createReadStream("", { fd }), createWriteStream(staged, { flags: "wx", mode: 0o600 }));
    const after = sourceStat(source);

    if (
      after.dev !== before.dev ||
      after.ino !== before.ino ||
      after.size !== before.size ||
      before.mtimeMs !== after.mtimeMs
    )
      return;
    const fork = await runtime.inHome(temp, () => forkSession(id));
    const path = transcriptPath(temp, fork.sessionId);

    if (!path || !(await runtime.sessionExists(fork.sessionId, temp))) return;
    const manifest = join(temp, "copy.json");
    const copy = new PrivateCopy(home, manifest);

    try {
      copy.write(relative(temp, path), contents(temp, path));
      copy.commit({ size: String(before.size), prefixSha256: prefixSha(source, before.size) });

      if (
        !copiedFiles(manifest, home)?.files.includes(relative(temp, path)) ||
        !(await runtime.sessionExists(fork.sessionId, home))
      ) {
        removeCopy(manifest, home);

        return;
      }
    } finally {
      copy.abort();
    }

    return fork.sessionId;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
