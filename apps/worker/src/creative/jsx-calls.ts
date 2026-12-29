import { sourcePositions } from "./source-positions.ts";

/** Compilers mark the calls they make from JSX as pure. */
const PURE_CALL = /\/\*\s*[@#]__PURE__\s*\*\/\s*(\(0,\s*[\w$.]+\)|[\w$.]+)\(/g;
const JSX_FUNCTION = /(?:^|[.\W_])(?:jsxs?|jsxDEV|createElement)\d*\)?$/;

/** An argument of a call or a property of its props. */
interface Part {
  readonly name: string;
  /** The code of a literal. Missing for an expression, which a bundler can replace with its result. */
  readonly literal?: string;
}

interface Element {
  /** Name of an HTML tag, or nothing for a component, which bundlers rename. */
  readonly tag: string;
  /** Name of the tag or component as this code has it. */
  readonly type: string;
  /** Number of JSX calls around this one. */
  readonly depth: number;
  readonly parts: readonly Part[];
}

/** A call in compiled code that creates one JSX element. */
export interface JsxCall {
  /** Index of the function, and of what follows the opening parenthesis. */
  readonly callee: number;
  readonly args: number;
  /** Missing when the code could not be read. */
  readonly element?: Element;
}

export interface CompiledFile {
  readonly code: string;
  readonly mappings: string;
}

const SPACE = /\s*/y;
const SKIPPED = /\s+|\/\/.*|\/\*[^]*?\*\//y;
const STRING = /"[^"\\]*(?:\\[^][^"\\]*)*"|'[^'\\]*(?:\\[^][^'\\]*)*'/y;
const REGEX = /\/(?:[^\\/[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/\w*/y;
const NUMBER = /\.?\d(?:[eE][+-]|[\w.])*/y;
const WORD = /[\w$\u0080-\uffff]+/y;
const TEMPLATE_TEXT = /[^`\\$]*(?:(?:\\[^]|\$(?!\{))[^`\\$]*)*/y;

/** Words that a value follows. */
const KEYWORD = /^(?:return|typeof|void|delete|case|do|else|in|of|instanceof|throw|new|await|yield)$/;

/** Stands for a nested JSX call among the tokens of the call around it. */
const NESTED = "<>";

const CLOSING = new Map([
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
  ["${", "}"],
]);

function matchAt(pattern: RegExp, code: string, index: number): string {
  pattern.lastIndex = index;

  return pattern.exec(code)?.[0] ?? "";
}

const ESCAPE = /\\(?:x([\da-f]{2})|u([\da-f]{4})|u\{([\da-f]+)\}|(\r\n|[^]))/gi;
const ESCAPED = new Map(Object.entries({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", 0: "\0" }));

/** Compilers write the same literal in different ways. */
function sameSpelling(token: string): string {
  if (/^["']./.test(token)) {
    const text = token.slice(1, -1).replace(ESCAPE, (_, byte?: string, unit?: string, point?: string, other = "") => {
      const hex = byte ?? unit ?? point;

      if (hex) return String.fromCodePoint(Number.parseInt(hex, 16));

      return /[\r\n\u2028\u2029]/.test(other) ? "" : (ESCAPED.get(other) ?? other);
    });

    return JSON.stringify(text);
  }

  const number = /^\.?\d/.test(token) ? Number(token.replaceAll("_", "")) : Number.NaN;

  return Number.isNaN(number) ? token : `${number}`;
}

/** The next token. A slash after a value divides, elsewhere it starts a regular expression. */
function tokenAt(code: string, index: number, previous: string): string {
  const regex = code[index] === "/" && (KEYWORD.test(previous) || !/[\w$)\]}"'`]$/.test(previous));

  return (
    matchAt(STRING, code, index) ||
    (regex && matchAt(REGEX, code, index)) ||
    matchAt(NUMBER, code, index) ||
    matchAt(WORD, code, index) ||
    (code[index] ?? "")
  );
}

/** Whether the code has only literals, which no bundler rewrites. */
function isLiteral(tokens: readonly string[]): boolean {
  return tokens.every((token, index) => {
    const previous = tokens[index - 1] ?? "";

    if (token === NESTED || /^(?:["'\d{}[\](),:]|\.\d|(?:true|false|null)$)/.test(token)) return true;

    return token === "-" ? /^[:,[(]?$/.test(previous) : tokens[index + 1] === ":" && /^[{,]$/.test(previous);
  });
}

function part(name: string, value: readonly string[]): Part {
  return value.length && isLiteral(value) ? { name, literal: value.join(" ") } : { name };
}

/** Splits at the commas outside brackets. */
function split(tokens: readonly string[]): string[][] {
  const list: string[][] = [[]];
  let depth = 0;

  for (const token of tokens) {
    if (CLOSING.has(token)) depth++;
    else if (/^[)\]}]$/.test(token)) depth--;

    if (token === "," && depth === 0) list.push([]);
    else list.at(-1)?.push(token);
  }

  return list.filter((item) => item.length);
}

function readElement(tokens: readonly string[], depth: number, tag: string): Element {
  const [type = [], props = [], ...others] = split(tokens);

  const properties =
    props[0] === "{"
      ? split(props.slice(1, -1)).map(([name = "", colon, ...value]) =>
          part(name.replace(/^["']|["']$/g, ""), colon === ":" ? value : []),
        )
      : [part("", props)];

  return {
    tag,
    type: tag || type.join(""),
    depth,
    parts: [...properties, ...others.map((value, index) => part(`${index}`, value))],
  };
}

interface CallStart extends JsxCall {
  readonly start: number;
}

interface OpenCall {
  readonly start: CallStart;
  readonly depth: number;
  readonly tokens: string[];
  /** Number of brackets around the call. */
  readonly brackets: number;
}

/** Reads a call with the ones inside it. Returns the end, or undefined when the code cannot be read. */
function readCall(
  code: string,
  outer: CallStart,
  starts: ReadonlyMap<number, CallStart>,
  elements: Map<CallStart, Element>,
): number | undefined {
  const open: OpenCall[] = [{ start: outer, depth: 0, tokens: [], brackets: 0 }];
  const brackets: string[] = [];
  let index = outer.args;

  for (let call = open.at(-1); call && index < code.length; call = open.at(-1)) {
    if (brackets.at(-1) === "`") {
      index += matchAt(TEMPLATE_TEXT, code, index).length;
      const token = code[index] === "$" ? "${" : "`";
      index += token.length;
      call.tokens.push(token);

      if (token === "`") brackets.pop();
      else brackets.push(token);
      continue;
    }

    const nested = starts.get(index);

    if (nested) {
      call.tokens.push(NESTED);
      open.push({ start: nested, depth: open.length, tokens: [], brackets: brackets.length });
      index = nested.args;
      continue;
    }

    const skipped = matchAt(SKIPPED, code, index);

    if (skipped) {
      index += skipped.length;
      continue;
    }

    const token = tokenAt(code, index, call.tokens.at(-1) ?? "");
    index += token.length;

    if (token === ")" && brackets.length === call.brackets) {
      const { args } = call.start;
      const tag = matchAt(STRING, code, args + matchAt(SPACE, code, args).length).slice(1, -1);
      elements.set(call.start, readElement(call.tokens, call.depth, tag));
      open.pop();
      continue;
    }

    call.tokens.push(sameSpelling(token));

    if (token === "`" || CLOSING.has(token)) brackets.push(token);
    else if (/^[)\]}]$/.test(token) && CLOSING.get(brackets.pop() ?? "") !== token) return undefined;
  }

  return open.length ? undefined : index;
}

/** Calls in their order in the code, which is the order of the opening tags in the file. */
function jsxCalls(code: string): JsxCall[] {
  const calls = [...code.matchAll(PURE_CALL)].flatMap((match): CallStart[] => {
    const [marked, callee = ""] = match;
    const args = match.index + marked.length;

    return JSX_FUNCTION.test(callee) ? [{ start: match.index, callee: args - callee.length - 1, args }] : [];
  });

  const starts = new Map(calls.map((call) => [call.start, call]));
  const elements = new Map<CallStart, Element>();
  let end = 0;

  for (const call of calls) if (call.start >= end) end = readCall(code, call, starts, elements) ?? end;

  return calls.map((call) => {
    const element = elements.get(call);

    return { callee: call.callee, args: call.args, ...(element && { element }) };
  });
}

/** Goes through the lines of the code along with calls that are in order. */
function lineFinder(starts: readonly number[]) {
  let line = 0;

  return (index: number) => {
    while ((starts[line + 1] ?? Infinity) <= index) line++;

    return { line, column: index - (starts[line] ?? 0) };
  };
}

function lineStarts(code: string, lineBreak: RegExp): number[] {
  return [0, ...Array.from(code.matchAll(lineBreak), (match) => match.index + match[0].length)];
}

/** Everything JavaScript takes for the end of a line. esbuild counts lines this way, bundlers only count "\n". */
const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/g;

/** The JSX calls of a bundle, by the index of their file in its source map. */
export function bundledCalls(code: string, mappings: string): ReadonlyMap<number, readonly JsxCall[]> {
  const lines = sourcePositions(mappings);
  const find = lineFinder(lineStarts(code, /\n/g));
  const files = new Map<number, JsxCall[]>();

  for (const call of jsxCalls(code)) {
    const position = lines[find(call.callee).line]?.[0];

    if (!position) continue;
    const calls = files.get(position.source);

    if (calls) calls.push(call);
    else files.set(position.source, [call]);
  }

  return files;
}

interface WrittenCall extends JsxCall {
  /** UTF-16 offset of the opening tag, or -1. */
  readonly offset: number;
}

function opensElement(text: string, offset: number, type: string): boolean {
  const name = /^<\s*([\w$.:-]*)/.exec(text.slice(offset, offset + type.length + 100))?.[1];

  return name === type || (name === "" && /^Fragment\d*$/.test(type));
}

function writtenCalls(text: string, { code, mappings }: CompiledFile): WrittenCall[] {
  const lines = sourcePositions(mappings);
  const find = lineFinder(lineStarts(code, LINE_BREAK));
  const starts = lineStarts(text, LINE_BREAK);

  return jsxCalls(code).map((call) => {
    const { line, column } = find(call.callee);
    const position = lines[line]?.findLast((candidate) => candidate.column <= column);
    const offset = position ? (starts[position.line] ?? 0) + position.sourceColumn : -1;

    return { ...call, offset: call.element && opensElement(text, offset, call.element.type) ? offset : -1 };
  });
}

/** Whether a bundler could have made the call from the written one. Everything compared here survives bundling. */
function canBe({ element: bundled }: JsxCall, { element: written }: WrittenCall): boolean {
  return (
    bundled !== undefined &&
    written !== undefined &&
    // A constant can also stand for the tag, such as one the project's bundler configuration defines.
    (!written.tag || bundled.tag === written.tag) &&
    bundled.depth === written.depth &&
    bundled.parts.length === written.parts.length &&
    written.parts.every(({ name, literal }, index) => {
      const other = bundled.parts[index];

      return other?.name === name && (literal === undefined || other.literal === literal);
    })
  );
}

/** Index in `written` for each bundled call, taking the first that fits, or undefined when they do not all fit. */
function firstFit(bundled: readonly JsxCall[], written: readonly WrittenCall[]): number[] | undefined {
  const found: number[] = [];

  for (const [index, candidate] of written.entries()) {
    const call = bundled[found.length];

    if (!call) break;

    if (canBe(call, candidate)) found.push(index);
  }

  return found.length === bundled.length ? found : undefined;
}

/**
 * Finds the opening tag in the project's file for each bundled call. The bundler keeps the calls of a file in order,
 * but removes code that never runs. So fit them from both ends. Where the two agree, no other place is possible.
 * The others are left out, so a layer never leads to the wrong element.
 */
export function openingTags(
  calls: readonly JsxCall[],
  text: string,
  compiled: CompiledFile,
): ReadonlyMap<JsxCall, number> {
  const written = writtenCalls(text, compiled);
  const first = firstFit(calls, written);
  const last = first && firstFit(calls.toReversed(), written.toReversed())?.toReversed();

  if (!last) return new Map();

  return new Map(
    calls.flatMap((call, index) => {
      const place = first[index] ?? -1;
      const offset = written[place]?.offset ?? -1;
      const agreed = place === written.length - 1 - (last[index] ?? 0);

      return agreed && offset !== -1 ? [[call, offset] as const] : [];
    }),
  );
}
