import { resolve } from "node:path";
import { ItemStatus, type CommandExecution, type Item } from "@canopy/contracts";
import { Option, Schema } from "effect";
import { type AdvisorChanges, compactAdvisorText, relativeFile } from "./advisor-material.ts";

// Command families are labels. The command, arguments, diagnostics prose and tool payloads can contain secrets.
const commandFamily =
  /^(?:(?:\/[^\s'"]+\/)?(?:bash|sh|zsh) -l?c ['"]?)?(bun test|(?:bun|npm|pnpm|yarn) (?:run )?(?:check:tmp|typecheck|lint|build|test)|(?:bunx |npx )?(?:tsc|oxlint)|cargo (?:test|check|build)|go (?:test|build)|git (?:diff|status|log|show)|python(?:3)? -m pytest|pytest|rg)(?=\s|['"]?$)/;

const knownTools = new Set(["Read", "Grep", "Glob", "WebFetch", "WebSearch"]);
const readInput = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ file_path: Schema.String })));

function sourcePath(workspace: string, dir: string, path: string) {
  if (
    !/^(?:[a-z]:)?[\w/\\. -]{1,240}\.(?:[cm]?[jt]sx?|py|go|rs|rb|c|h|cpp|hpp|cs|java|kt|swift|svelte|vue|css|html|sql|proto|sh|md)$/iu.test(
      path,
    ) ||
    /[/\\]{2}/u.test(path)
  )
    return "";

  return relativeFile(workspace, resolve(workspace, dir, path));
}

/** Keep only structured locations/codes and test counters in a small output tail. */
function diagnostics(workspace: string, command: CommandExecution, name: string) {
  const details = new Set<string>();
  const test = /(?:\btest|pytest|check:tmp)$/u.test(name);
  let lintRule = "";

  for (const line of command.output.slice(-8000).split("\n")) {
    if (details.size >= 6) break;
    const tsc = /^\s*(.+?)(?:\((\d{1,7}),(\d{1,7})\): |:(\d{1,7}):(\d{1,7}) - )error (TS\d{3,5}):/u.exec(line);

    if (tsc) {
      const file = sourcePath(workspace, command.cwd, tsc[1] ?? "");

      if (file) details.add(`${file}:${tsc[2] ?? tsc[4]}:${tsc[3] ?? tsc[5]} ${tsc[6]}`);
      continue;
    }

    const lint = /^\s*[×⚠!] (eslint|typescript|unicorn|oxc)\(([a-z][a-z-]{1,48})\):/u.exec(line);

    if (lint) lintRule = `${lint[1]}(${lint[2]})`;

    const location = lintRule && /^\s*╭─\[(.+?):(\d{1,7}):(\d{1,7})\]/u.exec(line);

    if (location) {
      const file = sourcePath(workspace, command.cwd, location[1] ?? "");

      if (file) details.add(`${file}:${location[2]}:${location[3]} ${lintRule}`);
      lintRule = "";
      continue;
    }

    if (!test) continue;
    const count = /^\s*(\d{1,7}) (pass|fail|skip|todo)\s*$/u.exec(line);

    if (count) details.add(`${count[1]} ${count[2]}`);

    const suite = /^(?:\s*FAIL\s+(.+?\.(?:test|spec)\.[cm]?[jt]sx?)\s*$|(.+?\.(?:test|spec)\.[cm]?[jt]sx?):\s*$)/u.exec(
      line,
    );

    if (suite) {
      const file = sourcePath(workspace, command.cwd, suite[1] ?? suite[2] ?? "");

      if (file) details.add(suite[1] ? `failed suite ${file}` : `suite ${file}`);
    }
  }

  return [...details].join(", ");
}

function commandEvidence(workspace: string, command: CommandExecution, status: string) {
  const name = commandFamily.exec(command.command.trimStart().slice(0, 256))?.[1];
  const exit = command.exitCode === undefined ? status : `exit ${command.exitCode}`;

  if (!name) return `Command: ${exit}`;

  const details = name.startsWith("git ") || name === "rg" ? "" : diagnostics(workspace, command, name);

  return `Command starting with ${name}: ${exit}${details ? ` (reported ${details})` : ""}`;
}

function answerExcerpt(text: string): string {
  const clean = text.trim();

  return clean.length <= 4500 ? clean : `${clean.slice(0, 2700)}\n[Middle omitted]\n${clean.slice(-1750)}`;
}

export class AdvisorEvidence {
  #answer = "";
  #unphased = false;
  readonly #observations = new Map<string, string>();

  constructor(
    readonly workspace: string,
    readonly redact: (text: string) => string,
  ) {}

  get subject(): string {
    return compactAdvisorText(this.#answer, 320);
  }

  /** Only top-level item completions from this turn reach the evidence collector. */
  record({ itemId, status, content }: Item): void {
    if (content.case === "agentMessage") {
      const { phase, text, asyncQuestions } = content.value;
      this.#unphased = !phase;
      this.#answer =
        status === ItemStatus.COMPLETED && (!phase || phase === "final_answer") && !asyncQuestions.length
          ? answerExcerpt(this.redact(text))
          : "";

      return;
    }

    // Providers without phases may publish progress text before continuing with tools.
    if (content.case === "userMessage" || (this.#unphased && content.case !== "advisorConsultation")) this.#answer = "";

    const outcome = ItemStatus[status]?.toLowerCase() ?? "unknown";
    let observation: string;

    switch (content.case) {
      case "commandExecution":
        observation = commandEvidence(this.workspace, content.value, outcome);
        break;
      case "toolCall": {
        const { server, name, inputJson, isError } = content.value;
        const tool = !server && knownTools.has(name) ? name : "Tool call";
        const read = tool === "Read" && inputJson.length <= 2048 ? readInput(inputJson) : Option.none();
        const file = Option.isSome(read) && sourcePath(this.workspace, "", read.value.file_path);
        observation = `${tool}${file ? ` ${file}` : ""}: ${isError ? "failed" : outcome}`;
        break;
      }

      case "webSearch":
        observation = `Web search: ${outcome}`;
        break;
      default:
        return;
    }

    this.#observations.delete(itemId);
    this.#observations.set(itemId, compactAdvisorText(this.redact(observation), 600));
    const oldest = this.#observations.keys().next();

    if (this.#observations.size > 24 && !oldest.done) this.#observations.delete(oldest.value);
  }

  material(changes: AdvisorChanges, includePatch: boolean): string {
    if (!this.#answer) return "";
    const files = changes.snapshot();

    return [
      `Final answer:\n${this.#answer}`,
      this.#observations.size &&
        `Recent observed tool outcomes (latest first):\n${compactAdvisorText([...this.#observations.values()].reverse().join("\n"), 2000)}`,
      files.summary &&
        `Observed file changes:\n${compactAdvisorText(includePatch ? files.material : files.summary, 4000)}`,
    ]
      .filter(Boolean)
      .join("\n\n");
  }
}
