import { parseResearchParameters } from "@canopy/domain/autoresearch";
import { isJsonObject, isJsonArray, parseJson } from "@canopy/domain/json";
import { InvalidError } from "./core-context.ts";

const incomplete = () => new InvalidError("The reply is incomplete. Check the research thread.");
export const searchLimit = 120;

// Catch machine responses before storing prose in the run or its exported report.
export function structuredReply(text: string) {
  if (/^[^\S\r\n]*(?:```|~~~)json\b/im.test(text)) return true;

  const structured = (part: string) => {
    if (!/^\s*(?:\{|\[)/.test(part)) return false;
    const value = parseJson(part);

    return isJsonObject(value) || isJsonArray(value);
  };

  if (structured(text)) return true;

  if (!text.includes("\n")) return false;

  // A long report can have many lines. Only materialize possible JSON records.
  for (const [line] of text.matchAll(/^[^\S\r\n]*[[{].*$/gm)) {
    if (structured(line)) return true;
  }

  return false;
}

function codeBlock(lines: string[], start: number) {
  const fence = /^(`{3,}|~{3,})[^`]*$/.exec(lines[start]?.trim() ?? "")?.[1];

  if (!fence) throw incomplete();

  for (let end = start + 1; end < lines.length; end++) {
    const line = lines[end]!.trim();

    if (line.startsWith(fence) && /^(`+|~+)$/.test(line))
      return { end, content: lines.slice(start + 1, end).join("\n") };
  }

  throw incomplete();
}

// Parse only headings outside fenced code so a query or a program can contain heading-like lines.
export function sections(text: string, checks = false) {
  const values = new Map<string, string[]>();
  const files: { path: string; content: string }[] = [];
  let block: string[] | undefined;
  const lines = text.split(/\r?\n/);

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const path = /^##[ \t]+File[ \t]+(\S+)[ \t]*$/i.exec(line)?.[1];

    if (path) {
      if (files.length >= 32) throw incomplete();

      while (lines[index + 1]?.trim() === "") index++;
      const { content, end } = codeBlock(lines, index + 1);
      files.push({ path, content });
      index = end;
      block = undefined;
      continue;
    }

    const heading =
      (checks && /^##\s+(checks)\s*$/i.exec(line)) ||
      /^##\s+(parent|strategy|hypothesis|prediction|falsification|analysis|parameters|sources|verdict|evidence|search)\s*$/i.exec(
        line,
      );

    if (heading) {
      const key = heading[1]!.toLowerCase();

      if (values.has(key)) throw incomplete();
      block = [];
      values.set(key, block);
      continue;
    }

    // Control headings must be on their own lines. Exhaustion is a separate reply.
    if (/^\s*##\s*(parent|file|strategy|search|exhausted)\b/i.test(line)) throw incomplete();

    if (!block && files.length && line.trim()) throw incomplete();

    if (/^\s*(?:```|~~~)/.test(line)) {
      const { end } = codeBlock(lines, index);
      block?.push(lines.slice(index, end + 1).join("\n"));
      index = end;
    } else block?.push(line);
  }

  function section(key: string, limit?: number) {
    const value = values.get(key)?.join("\n").trim();

    if (!value) throw new InvalidError(`Include a nonempty ${key} section.`);

    if (limit !== undefined && value.length > limit)
      throw new InvalidError(`Shorten the ${key} section from ${value.length} to at most ${limit} characters.`);

    if (structuredReply(value)) throw new InvalidError(`Write the ${key} section in plain language.`);

    return value;
  }

  const optional = (key: string, limit?: number) => (values.has(key) ? section(key, limit) : undefined);

  return { section, optional, files };
}

function scalar(value: string) {
  if (value === "true" || value === "false") return value === "true";

  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)) {
    const number = Number(value);

    if (!Number.isFinite(number)) throw incomplete();

    return number;
  }

  return value;
}

function validName(name: string) {
  return (
    /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(name) &&
    !name.split(".").some((part) => ["__proto__", "constructor", "prototype"].includes(part))
  );
}

function inheritedParameters(json: string) {
  if (Buffer.byteLength(json) > 16384) throw incomplete();
  const entries = new Map(Object.entries(parseResearchParameters(json)));

  if (entries.size > 64) throw incomplete();

  for (const [name, value] of entries) {
    if (!validName(name) || structuredReply(String(value))) throw incomplete();
  }

  return entries;
}

export function candidateInput(
  text: string | undefined,
  parentJson: string,
  sweep?: { parameter: string; value: number },
) {
  const entries = inheritedParameters(parentJson);
  const changed = new Set<string>();
  const lines = text?.split("\n") ?? [];

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!.trim();

    if (!line) continue;
    const reset = /^[-*]\s+reset\s+(\S+)$/.exec(line);
    const field = /^[-*]\s+([^:\s]+):\s*(.*)$/.exec(line);
    const name = reset?.[1] ?? field?.[1];

    if (!name || !validName(name) || changed.has(name)) throw incomplete();
    changed.add(name);

    if (reset) {
      if (!entries.delete(name)) throw incomplete();
      continue;
    }

    if (!field) throw incomplete();
    let value;

    if (field[2]) value = scalar(field[2]);
    else {
      const { end, content } = codeBlock(lines, index + 1);

      if (end === index + 2) throw incomplete();
      index = end;
      value = content;
    }

    if (structuredReply(String(value))) throw incomplete();
    entries.set(name, value);
  }

  if (sweep) {
    if (!validName(sweep.parameter) || !Number.isFinite(sweep.value)) throw incomplete();
    entries.set(sweep.parameter, sweep.value);
  }

  if ((text !== undefined && !changed.size) || entries.size > 64) throw incomplete();
  const json = JSON.stringify(Object.fromEntries(entries));

  if (Buffer.byteLength(json) > 16384) throw incomplete();

  return json;
}

export function citations(text: string) {
  if (/^none\.?$/i.test(text)) return [];
  const values = text.split("\n").filter((line) => line.trim());

  return values.map((value) => {
    const url = URL.parse(value.trim().replace(/^[-*]\s+/, ""));

    if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password || url.href.length > 1500)
      throw new InvalidError(
        "List one HTTP or HTTPS URL per line without credentials. Keep each URL within 1500 characters.",
      );

    return url.href;
  });
}
