import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { text as readText } from "node:stream/consumers";
import { governNodeSpawn } from "@canopy/process-governor";
import { Schema } from "effect";
import { bundledCalls, openingTags, type CompiledFile, type JsxCall } from "./jsx-calls.ts";
import transform from "./jsx-transform.js.txt" with { type: "text" };
import { exited } from "./process-tree.ts";
import type { RemotionProject, ScriptRuntime } from "./project.ts";

const LOADERS = new Map([
  [".tsx", "tsx"],
  [".jsx", "jsx"],
  [".js", "jsx"],
]);

const sourceMap = Schema.fromJsonString(
  Schema.Struct({
    sources: Schema.Array(Schema.String),
    sourcesContent: Schema.Array(Schema.NullOr(Schema.String)),
    mappings: Schema.String,
  }),
);

const compiledFiles = Schema.fromJsonString(
  Schema.Array(Schema.NullOr(Schema.Struct({ code: Schema.String, mappings: Schema.String }))),
);

export interface SourceFile {
  /** Relative to the project, with forward slashes. */
  readonly path: string;
  /** Of the file as it was rendered. */
  readonly sha256: string;
}

interface BundledFile {
  readonly path: string;
  readonly text: string;
  readonly loader: string;
  readonly calls: readonly JsxCall[];
}

/** A relative path for use in a preview, or undefined on another Windows drive. */
export function relativePath(from: string, to: string): string | undefined {
  const path = relative(from, to);

  return isAbsolute(path) ? undefined : path.split(sep).join("/") || ".";
}

const BYTE_ORDER_MARK = "\ufeff";

/**
 * Bundlers drop the byte order mark of a file, but its hash and offsets include it. Counts only when the rest of
 * the file is exactly what was rendered, so a file that changed keeps the hash of the rendered source.
 */
async function startsWithMark(path: string, text: string): Promise<boolean> {
  const file = Bun.file(path);

  try {
    if (file.size !== Buffer.byteLength(text) + 3) return false;

    return Buffer.from(BYTE_ORDER_MARK + text).equals(await file.bytes());
  } catch {
    return false;
  }
}

/** Numbers the JSX elements of the project's files in the layer reader's copy of the bundle. */
export class JsxSources {
  readonly files: SourceFile[] = [];
  /** Index of the file and UTF-16 offset of the opening tag, by element number. */
  readonly targets: (readonly [file: number, offset: number])[] = [];
  readonly #indexes = new Map<string, number>();
  #scripts = 0;

  constructor(
    readonly project: RemotionProject,
    readonly runtime: ScriptRuntime,
    readonly temporary: string,
    readonly signal: AbortSignal,
  ) {}

  /** Returns the script unchanged when it has no JSX from the project or its positions cannot be found. */
  async number(script: string, code: string): Promise<string> {
    try {
      const files = await this.#bundledFiles(script, code);

      const [compiled, marked] = await Promise.all([
        files.length ? this.#compile(files) : [],
        Promise.all(files.map(({ path, text }) => startsWithMark(resolve(this.project.root, path), text))),
      ]);

      const numbers: { readonly call: JsxCall; readonly number: number }[] = [];

      files.forEach((file, index) => {
        const result = compiled[index];

        if (!result) return;
        const mark = marked[index] ? BYTE_ORDER_MARK : "";
        let fileIndex: number | undefined;

        for (const [call, offset] of openingTags(file.calls, file.text, result)) {
          // A single source can contain thousands of elements. Hash its bytes only on the first match.
          fileIndex ??= this.#file(file.path, mark + file.text);
          const target = [fileIndex, mark.length + offset] as const;
          numbers.push({ call, number: this.targets.push(target) - 1 });
        }
      });

      return numberCalls(code, numbers);
    } catch {
      this.signal.throwIfAborted();

      return code;
    }
  }

  #file(path: string, text: string): number {
    const sha256 = createHash("sha256").update(text).digest("hex");
    const key = `${path}\0${sha256}`;
    const index = this.#indexes.get(key) ?? this.files.push({ path, sha256 }) - 1;
    this.#indexes.set(key, index);

    return index;
  }

  async #bundledFiles(script: string, code: string): Promise<BundledFile[]> {
    const map = Bun.file(`${script}.map`);

    if (!(await map.exists())) return [];
    const { sources, sourcesContent, mappings } = Schema.decodeUnknownSync(sourceMap)(await map.text());

    const own = sources.flatMap((name, index) => {
      const loader = LOADERS.get(extname(name));
      const text = sourcesContent[index];

      if (!loader || !text || /(?:^|\/)node_modules\//.test(name)) return [];
      const path = relativePath(this.project.root, resolve(this.project.root, name));

      return path ? [{ index, path, text, loader }] : [];
    });

    if (!own.length) return [];
    const calls = bundledCalls(code, mappings);

    return own.flatMap(({ index, ...file }) => {
      const found = calls.get(index);

      return found ? [{ ...file, calls: found }] : [];
    });
  }

  async #compile(files: readonly BundledFile[]): Promise<readonly (CompiledFile | null)[]> {
    const script = join(this.temporary, `jsx-transform-${this.#scripts++}.cjs`);
    await writeFile(script, transform, { mode: 0o600, flag: "wx" });
    const { command, env } = this.runtime;

    const child = governNodeSpawn("harness", () =>
      spawn(command, [script, this.project.cliPackage, this.project.root], {
        cwd: this.project.root,
        env: { ...process.env, ...env, TMPDIR: this.temporary, TEMP: this.temporary, TMP: this.temporary },
        windowsHide: true,
        stdio: ["pipe", "pipe", "ignore"],
        signal: this.signal,
      }),
    );

    const closed = exited(child);
    // A process that failed to start also breaks the pipe. Its exit is what gets reported.
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(files.map(({ text, loader }) => ({ text, loader }))));
    const [output, code] = await Promise.all([readText(child.stdout), closed]);

    if (code !== 0) throw new Error("The project's JSX could not be compiled.");

    return Schema.decodeUnknownSync(compiledFiles)(output);
  }
}

/** Puts canopyElement(number, function, …) in place of function(…). The page defines it. */
function numberCalls(code: string, numbers: { readonly call: JsxCall; readonly number: number }[]): string {
  const parts: string[] = [];
  let end = 0;

  for (const { call, number } of numbers.toSorted((a, b) => a.call.args - b.call.args)) {
    parts.push(code.slice(end, call.callee), `canopyElement(${number},`, code.slice(call.callee, call.args - 1), ",");
    end = call.args;
  }

  return parts.join("") + code.slice(end);
}
