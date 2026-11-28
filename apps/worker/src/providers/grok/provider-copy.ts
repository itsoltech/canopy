import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { z } from "zod";
import { copiedFiles, PrivateCopy, removeCopy } from "../../import/copy.ts";
import { lines, prefixSha, readRange, readSourceText, sourceStat } from "../../import/read.ts";

const summary = z.object({ info: z.object({ id: z.string(), cwd: z.string() }), chat_format_version: z.literal(1) });

/** Persist the size, file identity and tail observed when ACP settled the turn. */
export function grokCheckpoint(home: string, cwd: string, id: string) {
  if (!z.uuid().safeParse(id).success) return "";
  const root = realpathSync(home);
  const file = { root, path: join(root, encodeURIComponent(cwd), id, "chat_history.jsonl") };
  const stat = sourceStat(file);

  if (stat.nlink !== 1 || !stat.size) return "";
  const count = Math.min(stat.size, 65536);

  const hash = createHash("sha256")
    .update(readRange(file, stat.size - count, count))
    .digest("hex");

  return [stat.dev, stat.ino, stat.size, hash].join("/");
}

/** The ACP session loader rebuilds its prompt from chat_history. Config, system prompts and tools come from the target. */
export function adoptGrokHistory(sourceHome: string, targetHome: string, cwd: string, id: string) {
  if (!/^[0-9a-f-]{36}$/iu.test(id)) return false;
  const root = realpathSync(sourceHome);
  const rel = join(encodeURIComponent(cwd), id);
  const metadata = { root, path: join(root, rel, "summary.json") };

  if (sourceStat(metadata).nlink !== 1) return false;
  const text = readSourceText(metadata, 1024 * 1024);

  if (!text) return false;
  const parsed = summary.safeParse(JSON.parse(text));

  if (!parsed.success || parsed.data.info.id !== id || parsed.data.info.cwd !== cwd) return false;
  const history = { root, path: join(root, rel, "chat_history.jsonl") };
  const stat = sourceStat(history);

  if (stat.nlink !== 1 || !stat.size) return false;

  if (sourceHome === targetHome) return true;

  if (lstatSync(join(targetHome, rel), { throwIfNoEntry: false })) return false;
  const temp = mkdtempSync(join(tmpdir(), "canopy-switch-grok-"));

  try {
    const manifest = join(temp, "copy.json");
    const copy = new PrivateCopy(targetHome, manifest);

    try {
      function* records() {
        let offset = 0;

        for (const line of lines(history, 0, stat.size)) {
          if (!line.text.trim()) throw new Error("The Grok conversation contains an incomplete record.");
          JSON.parse(line.text);
          yield line.text + "\n";
          offset = line.end;
        }

        const after = sourceStat(history);

        if (
          offset !== stat.size ||
          after.ino !== stat.ino ||
          after.size !== stat.size ||
          after.mtimeMs !== stat.mtimeMs
        )
          throw new Error("The Grok conversation changed while preparing the target profile.");
      }

      copy.write(join(rel, "chat_history.jsonl"), records());
      copy.write(join(rel, "summary.json"), [text]);
      copy.commit({ size: String(stat.size), prefixSha256: prefixSha(history, stat.size) });

      if (copiedFiles(manifest, targetHome)?.files.length !== 2) {
        removeCopy(manifest, targetHome);

        return false;
      }

      return true;
    } finally {
      copy.abort();
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
