import type { ToolCall } from "@canopy/contracts";
import { Option, Schema } from "effect";
import { relativeFile } from "./advisor-material.ts";

const readInput = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ file_path: Schema.String })));
const digest = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");

// Claude's Read result prefixes each source line with its line number and an arrow or a tab.
function numberedSource(output: string): string | undefined {
  const lines = output.split("\n");

  if (lines.at(-1) === "") lines.pop();

  for (const [index, line] of lines.entries()) {
    const prefix = /^ *(\d{1,7})[→\t]/u.exec(line);

    if (prefix?.[1] !== String(index + 1)) return;
    lines[index] = line.slice(prefix[0].length);
  }

  return lines.join("\n");
}

/** Only a completed native Read can make previously observed bytes available to this turn's advisor. */
export class AdvisorReadReceipts {
  readonly #files = new Map<string, Set<string>>();

  record(tool: ToolCall, cwd: string, completed: boolean) {
    if (tool.name !== "Read" || tool.server || tool.inputJson.length > 2048) return;
    const input = readInput(tool.inputJson);

    if (Option.isNone(input)) return;
    const name = relativeFile(cwd, input.value.file_path);

    if (!name) return;
    this.#files.delete(name);

    if (!completed || tool.isError || tool.images.length || !tool.output || tool.output.length > 192 * 1024) return;
    const hashes = new Set([digest(tool.output)]);
    const source = numberedSource(tool.output);

    if (source !== undefined) hashes.add(digest(source));
    this.#files.set(name, hashes);
    const oldest = this.#files.keys().next();

    if (this.#files.size > 32 && !oldest.done) this.#files.delete(oldest.value);
  }

  get hasFiles() {
    return this.#files.size > 0;
  }

  hasPath(path: string) {
    return this.#files.has(path);
  }

  matches(path: string, source: string) {
    const hashes = this.#files.get(path);

    return (
      !!hashes && (hashes.has(digest(source)) || (source.endsWith("\n") && hashes.has(digest(source.slice(0, -1)))))
    );
  }
}
